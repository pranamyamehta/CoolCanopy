"""Generate an immutable release and atomically select it after all checks."""

import argparse
import hashlib
import json
import math
import os
import re
import shutil
import uuid
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
import rasterio
from pydantic import (
    AliasChoices,
    BaseModel,
    Field,
    HttpUrl,
    ValidationError,
    field_validator,
)
from rasterio.features import rasterize
from rasterio.transform import from_origin
from rasterio.warp import transform_geom
from shapely import box, get_parts, make_valid, union_all
from shapely.geometry import shape

from . import landsat as ls

STEP = ls.SIZE * ls.RES
ROOT = Path(__file__).resolve().parents[1]


class Source(BaseModel):
    file: str
    url: HttpUrl
    publisher: str = Field(min_length=1)
    licence: str = Field(min_length=1)
    vintage: date | str = Field(validation_alias=AliasChoices("vintage", "effective"))

    method: str | None = None
    retrieved: date
    sha256: str = Field(pattern="^[a-f0-9]{64}$")
    verified_open: bool = Field(
        validation_alias=AliasChoices("verified_open", "verified_open_official")
    )

    @field_validator("vintage")
    @classmethod
    def validate_vintage(cls, value):
        if isinstance(value, str):
            date.fromisoformat(value + "-01" if len(value) == 7 else value)
        return value

    def read(self, crs):
        path = ROOT / "config" / self.file
        if not self.verified_open or not path.resolve().is_relative_to(ROOT / "config"):
            raise ls.SetupError("Verify the open licence and config file path")
        if not path.is_file():
            raise ls.SetupError(
                f"Missing boundary file config/{self.file}. See LANDSAT.md."
            )
        raw = path.read_bytes()
        if hashlib.sha256(raw).hexdigest() != self.sha256:
            raise ls.SetupError(f"Boundary checksum changed: {self.file}")
        result = []
        for feature in json.loads(raw)["features"]:
            geometry = feature["geometry"]
            original = shape(geometry)
            if not original.is_valid or original.geom_type not in (
                "Polygon",
                "MultiPolygon",
            ):
                raise ls.SetupError(f"Invalid source polygon in {self.file}")
            polygon = shape(transform_geom("EPSG:4326", crs, geometry))
            # Projection can collapse extremely short segments. Only accept
            # re-noding when the projected area is unchanged to one part per trillion (1 mm² floor).
            if not polygon.is_valid:
                fixed = union_all(
                    [
                        part
                        for part in get_parts(make_valid(polygon))
                        if part.geom_type in ("Polygon", "MultiPolygon")
                    ]
                )
                if math.isclose(fixed.area, polygon.area, rel_tol=1e-12, abs_tol=1e-6):
                    polygon = fixed
            if (
                polygon.geom_type not in ("Polygon", "MultiPolygon")
                or polygon.is_empty
                or not polygon.is_valid
            ):
                raise ls.SetupError(f"Invalid polygon in {self.file}")
            result.append((feature["properties"], polygon))
        return result


class Settings(BaseModel):
    # WGS84 UTM zones 1–60, north or south. The analysis grid uses metres.
    grid_crs: str = Field(pattern=r"^EPSG:32[67](0[1-9]|[1-5][0-9]|60)$")
    municipality: Source
    wards: Source
    expected_wards: int | None = Field(default=None, gt=0)
    sites: Source | None = None
    season_start: str
    season_end: str
    min_recent: float | None = Field(default=None, gt=0, le=1)
    min_total: float | None = Field(default=None, gt=0, le=1)
    min_season: float | None = Field(default=None, gt=0, le=1)


def load_settings(path, audit):
    if not path.is_file():
        raise ls.SetupError(
            f"Missing {path.name}. Add the city settings described in LANDSAT.md."
        )
    try:
        settings = Settings.model_validate_json(path.read_bytes())
    except ValidationError as exc:
        errors = []
        for error in exc.errors(include_input=False):
            field = ".".join(map(str, error["loc"])) or "JSON"
            errors.append(f"{field} ({error['msg']})")
        raise ls.SetupError(
            f"{path.name} needs valid values for "
            + ", ".join(errors)
            + ". See LANDSAT.md for the boundary files and settings."
        ) from None
    for name in ("season_start", "season_end"):
        value = getattr(settings, name)
        try:
            date.fromisoformat("2021-" + value)
        except ValueError:
            raise ls.SetupError(
                f"{path.name}: set {name} to a valid MM-DD date every year."
            ) from None
    if (
        settings.min_recent
        and settings.min_total
        and settings.min_recent > settings.min_total
    ):
        raise ls.SetupError(f"{path.name}: min_recent cannot exceed min_total.")
    missing = [
        name
        for name in ("min_recent", "min_total", "min_season")
        if getattr(settings, name) is None
    ]
    if missing and not audit:
        raise ls.SetupError(
            f"{path.name} needs coverage limits before publishing: {', '.join(missing)}. "
            "Run Refresh Landsat with 'Measure coverage only' checked, then set the limits from the audit. See LANDSAT.md."
        )
    return settings


def geometry(settings):
    city = union_all([g for _, g in settings.municipality.read(settings.grid_crs)])
    wards = settings.wards.read(settings.grid_crs)
    if settings.expected_wards and len(wards) != settings.expected_wards:
        raise ls.SetupError(
            f"Expected {settings.expected_wards} wards but found {len(wards)}. Check {settings.wards.file}."
        )
    polygons = [g for _, g in wards]
    merged = union_all(polygons)
    if (
        city.is_empty
        or not wards
        or abs(sum(g.area for g in polygons) - merged.area) > 1
        or city.symmetric_difference(merged).area > 1
    ):
        raise ls.SetupError("Check municipal extent, ward gaps and overlaps")
    areas = [{"id": str(p["id"]), "name": p["name"]} for p, _ in wards]
    if len({a["id"] for a in areas}) != len(areas) or any(
        not a["name"] or a["id"] in ("", "None") for a in areas
    ):
        raise ls.SetupError("Missing or duplicate ward identifiers")
    return city, polygons, areas


def grid(city, polygons, resolution=ls.RES):
    size = STEP // resolution
    left, bottom, right, top = city.bounds
    for x in range(math.floor(left / STEP) * STEP, math.ceil(right), STEP):
        for y in range(math.ceil(top / STEP) * STEP, math.floor(bottom), -STEP):
            bounds = box(x, y - STEP, x + STEP, y)
            if not city.intersects(bounds):
                continue
            transform = from_origin(x, y, resolution, resolution)
            labels = rasterize(
                [(g, i) for i, g in enumerate(polygons, 1) if g.intersects(bounds)],
                out_shape=(size, size),
                transform=transform,
                dtype="int32",
            )
            if labels.any():
                yield x, y, labels, transform


def write(path, value):
    temp = path.with_suffix(".tmp")
    temp.write_text(
        json.dumps(value, allow_nan=False, ensure_ascii=False), encoding="utf8"
    )
    temp.replace(path)


def rankings(areas):
    def percentile(values):
        ordered = np.sort(values)
        return (
            np.searchsorted(ordered, values, "left")
            + np.searchsorted(ordered, values, "right")
            - 1
        ) / max(1, 2 * (len(values) - 1))

    if len(areas) < 2:
        return []
    scores = (
        percentile([a["temperature"]["mean"] for a in areas])
        + percentile([-a["ndvi"]["mean"] for a in areas])
    ) / 2
    return sorted(
        [
            {
                "id": a["id"],
                "name": a["name"],
                "score": round(float(s), 8),
                "temperature": a["temperature"]["mean"],
                "ndvi": a["ndvi"]["mean"],
                "rank": 1 + int(np.sum(scores.round(8) > round(float(s), 8))),
            }
            for s, a in zip(scores, areas)
        ],
        key=lambda a: a["rank"],
    )


def summarize(rows, metric, counts, sums, recent, earliest, latest, total, current):
    if np.any(total == 0):
        raise ValueError("Area without pixel centres")
    for i, row in enumerate(rows):
        n = int(counts[i])
        info = {
            "mean": float(sums[i] / n) if n else None,
            "pixels": n,
            "coverage": float(n / total[i]),
            "missing": float(1 - n / total[i]),
        }
        if current:
            info.update(
                recent=float(recent[i] / total[i]),
                older=float((n - recent[i]) / total[i]),
                first=str(ls.EPOCH + timedelta(days=int(earliest[i]))) if n else None,
                last=str(ls.EPOCH + timedelta(days=int(latest[i]))) if n else None,
            )
        row[metric] = info


def save_tile(path, transform, bands, crs):
    with rasterio.open(
        path,
        "w",
        driver="GTiff",
        width=ls.SIZE,
        height=ls.SIZE,
        crs=crs,
        transform=transform,
        count=len(bands),
        dtype="float32",
        nodata=-9999,
        tiled=True,
        compress="deflate",
        predictor=3,
    ) as dest:
        for i, (key, band) in enumerate(bands.items(), 1):
            dest.write(band.astype("float32"), i)
            dest.set_band_description(i, key)
    with rasterio.open(path) as src:
        for i, band in enumerate(bands.values(), 1):
            if not np.array_equal(src.read(i), band.astype("float32")):
                raise ValueError("Raster verification failed")


def fallback_mask(days, stop):
    """stop is the exclusive end of the observation window."""
    return (stop - ls.EPOCH).days - 1 - days > 90


def period(folder, city, polygons, areas, window, tz, crs):
    name, first, stop = window
    current = name == "current"
    folder.mkdir()
    bounds = shape(transform_geom(crs, "EPSG:4326", city.__geo_interface__)).bounds
    image, ids = ls.query(bounds, first, stop, current, tz)
    rows = [{"id": None, "name": "Municipality"}] + [a.copy() for a in areas]
    size = len(rows)
    total = np.zeros(size)
    stats = {
        key: [
            np.zeros(size),
            np.zeros(size),
            np.zeros(size),
            np.full(size, np.inf),
            np.zeros(size),
        ]
        for key in ls.METRICS
    }
    files = []
    for x, y, labels, transform in grid(city, polygons):
        tile = ls.pixels(image, crs, x, y)

        def count(mask, weights=None, labels=labels):
            out = np.bincount(labels[mask], weights=weights, minlength=size)
            out[0] = out.sum()
            return out

        inside = labels > 0
        total += count(inside)
        bands = {}
        for metric in ls.METRICS:
            data = tile[metric]
            valid = inside & (data != -9999)
            values = data[valid]
            limit = (-125, 101) if metric == "temperature" else (-1, 1)
            if not np.all((values >= limit[0]) & (values <= limit[1])):
                raise ValueError(f"Invalid {metric} values")
            counts, sums, recent, earliest, latest = stats[metric]
            counts += count(valid)
            sums += count(valid, values)
            bands[metric] = np.where(valid, data, -9999)
            if current:
                day = tile[metric + "_day"]
                scene = tile[metric + "_scene"]
                age = (stop - ls.EPOCH).days - 1 - day
                if not np.all(
                    (
                        (day >= (first - ls.EPOCH).days)
                        & (age >= 0)
                        & (scene >= 1)
                        & (scene <= len(ids))
                    )[valid]
                ):
                    raise ValueError("Invalid acquisition date or scene")
                older = fallback_mask(day, stop)
                recent += count(valid & ~older)
                np.minimum.at(earliest, labels[valid], day[valid])
                np.maximum.at(latest, labels[valid], day[valid])
                for suffix, array in [
                    ("_day", day),
                    ("_scene", scene),
                    ("_older", older),
                ]:
                    bands[metric + suffix] = np.where(valid, array, -9999)
        path = folder / f"{x}_{y}.tif"
        save_tile(path, transform, bands, crs)
        files.append(
            {
                "file": path.name,
                "bounds": [x, y - STEP, x + STEP, y],
                "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
            }
        )
    for key, arrays in stats.items():
        arrays[3][0] = arrays[3][1:].min()
        arrays[4][0] = arrays[4][1:].max()
        summarize(rows, key, *arrays, total, current)
    write(folder / "areas.json", rows)
    write(folder / "tiles.json", files)
    return rows, {
        "start": str(first),
        "end": str(stop - timedelta(days=1)),
        "scenes": ids,
        "method": "latest clear" if current else "per-pixel median",
        "tiles": len(files),
    }


def validate(rows, settings, current):
    for row in rows:
        for metric in ls.METRICS:
            values = row[metric]
            minimum = settings.min_total if current else settings.min_season
            if values["coverage"] < minimum or (
                current and values["recent"] < settings.min_recent
            ):
                raise ValueError(f"Poor coverage {row['name']} {metric}: {values}")


def site_rankings(folder, settings, boundary):
    """Sample only documented candidate footprints, never infer vacant land."""
    if not settings.sites:
        return {"reason": "No verified planting site polygons", "rankings": []}
    from rasterio.features import geometry_mask
    from rasterio.transform import from_bounds

    candidates = []
    excluded = []
    tiles = json.loads((folder / "tiles.json").read_bytes())
    seen = set()
    for props, polygon in settings.sites.read(settings.grid_crs):
        identifier = str(props["id"])
        if (
            identifier in seen
            or not boundary.covers(polygon)
            or props.get("suitable") is not True
        ):
            raise ValueError("Check site approval, ID and extent")
        seen.add(identifier)
        row = {"id": identifier, "name": props["name"]}
        total = 0
        values = {m: [] for m in ls.METRICS}
        recent = {m: 0 for m in ls.METRICS}
        for tile in tiles:
            if not polygon.intersects(box(*tile["bounds"])):
                continue
            transform = from_bounds(*tile["bounds"], ls.SIZE, ls.SIZE)
            inside = geometry_mask(
                [polygon], (ls.SIZE, ls.SIZE), transform, invert=True
            )
            total += int(inside.sum())
            with rasterio.open(folder / tile["file"]) as src:
                for metric in ls.METRICS:
                    data = src.read(src.descriptions.index(metric) + 1)
                    older = src.read(src.descriptions.index(metric + "_older") + 1)
                    valid = inside & (data != src.nodata)
                    values[metric].append(data[valid])
                    recent[metric] += int((valid & (older == 0)).sum())
        if not total:
            excluded.append({"id": identifier, "reason": "No pixel centres"})
            continue
        for metric in ls.METRICS:
            samples = np.concatenate(values[metric])
            row[metric] = {
                "coverage": samples.size / total,
                "recent": recent[metric] / total,
                "mean": float(samples.mean()) if samples.size else None,
            }
        try:
            validate([row], settings, True)
        except ValueError:
            excluded.append({"id": identifier, "reason": "Insufficient coverage"})
        else:
            candidates.append(row)
    return {
        "rankings": rankings(candidates),
        "excluded": excluded,
        "reason": "Need two comparable sites" if len(candidates) < 2 else None,
        "notice": "Check land on the ground and get permission before planting.",
    }


def build(city, base, audit, cutoff):
    key = city["id"]
    tz = city["timezone"]
    today = datetime.now(ZoneInfo(tz)).date()
    cutoff = cutoff or today
    if cutoff > today:
        raise ValueError("Future cutoff")
    settings = load_settings(ROOT / "config" / f"{key}.pipeline.json", audit)
    boundary, wards, areas = geometry(settings)
    windows = list(ls.windows(cutoff, settings.season_start, settings.season_end))
    ls.initialize()
    cover_meta = {}
    if not audit:
        from backend.landcover import SOURCE
        from backend.landcover import validate as validate_cover

        from .cover import baseline

        # WorldCover is a fixed historical baseline. Reuse it across daily checks.
        marker = base.parents[2] / "latest.json"
        previous = None
        if marker.exists():
            old_id = json.loads(marker.read_bytes())["release"]
            if not re.fullmatch("[a-f0-9]{32}", old_id):
                raise ValueError("Invalid release ID")
            previous = base.parents[1] / old_id / key / "land-cover.json"
        if previous and previous.is_file():
            raw = previous.read_bytes()
            prior_meta = json.loads((previous.parent / "metadata.json").read_bytes())
            if hashlib.sha256(raw).hexdigest() != prior_meta["land_cover"]["sha256"]:
                raise ValueError("WorldCover checksum mismatch")
            cover = json.loads(raw)
            validate_cover(
                cover, settings.model_dump(mode="json"), [a["id"] for a in areas]
            )
        else:
            cover = baseline(
                settings, areas, grid(boundary, wards, SOURCE["resolution_m"])
            )
        write(base / "land-cover.json", cover)
        cover_meta["land_cover"] = {
            **SOURCE,
            "retrieved": cover["retrieved"],
            "sha256": hashlib.sha256(
                (base / "land-cover.json").read_bytes()
            ).hexdigest(),
        }
    for window in windows:
        name = window[0]
        print(key, name, flush=True)
        rows, details = period(
            base / name, boundary, wards, areas, window, tz, settings.grid_crs
        )
        if not audit:
            validate(rows, settings, name == "current")
            if name == "current":
                from . import backdrop
                from .candidates import generate

                cover_meta["backdrop"] = backdrop.generate(
                    base, boundary, grid(boundary, wards), settings.grid_crs, cutoff, tz
                )

                points, screening = generate(
                    base / name,
                    boundary,
                    wards,
                    areas,
                    grid(boundary, wards),
                    settings.grid_crs,
                    cutoff,
                    tz,
                )
                write(base / "candidates.json", points)
                cover_meta["screening"] = {
                    **screening,
                    "sha256": hashlib.sha256(
                        (base / "candidates.json").read_bytes()
                    ).hexdigest(),
                }
                write(base / "rankings.json", rankings(rows[1:]))
                write(
                    base / "sites.json", site_rankings(base / name, settings, boundary)
                )
        write(base / name / "metadata.json", details)
    write(
        base / "metadata.json",
        {
            **cover_meta,
            "city": city,
            "cutoff": str(cutoff),
            "config": settings.model_dump(mode="json"),
            "periods": [w[0] for w in windows],
            "crs": settings.grid_crs,
            "pixel_metres": ls.RES,
            "sources": [
                {
                    "url": "https://developers.google.com/earth-engine/datasets/catalog/"
                    + s.replace("/", "_"),
                    "collection": s,
                    "licence": "USGS Landsat public domain",
                }
                for s in ls.CATALOGS
            ],
            "temperature": "ground surface temperature (°C)",
            "ndvi": "vegetation index, unitless",
            "ranking": "Ward priority: equal mean of heat and inverse NDVI percentiles. Check land on the ground and get permission.",
            "version": os.getenv("GITHUB_SHA", "local"),
            "retrieved": datetime.now(UTC).isoformat(),
        },
    )


def publish(root, cities, audit=False, cutoff=None):
    try:
        _stage(root, cities, audit, cutoff)
    except Exception:
        if not audit and (root / "latest.json").exists():
            write(root / "failure.json", {"failed": datetime.now(UTC).isoformat()})
        raise
    if not audit:
        (root / "failure.json").unlink(missing_ok=True)


def _stage(root, cities, audit, cutoff):
    if not cities:
        raise ValueError("No cities")
    release = uuid.uuid4().hex
    target = root / "releases" / release
    for city in cities:
        print("Processing", city["id"], flush=True)
        base = target / city["id"]
        base.mkdir(parents=True)
        try:
            build(city, base, audit, cutoff)
        except Exception as error:
            if __name__ == "__main__" and os.getenv("GITHUB_ACTIONS") == "true":
                reason = (
                    str(error)
                    if isinstance(error, ls.SetupError)
                    or str(error).startswith("Poor coverage")
                    else type(error).__name__
                )
                (ROOT / "refresh-error.txt").write_text(
                    f"{city['id']}: {reason}", encoding="utf8"
                )
            raise
    if not audit:
        rotate(root, [city["id"] for city in cities], release)


def rotate(root, cities, release):
    from backend.releases import read, validate_pair

    marker = root / "latest.json"
    pointer = {"release": release, "last_updated": datetime.now(UTC).isoformat()}
    if marker.exists():
        old = read(marker)
        pointer["previous"] = {
            k: old[k] for k in ("release", "last_updated", "images") if k in old
        }
    validate_pair(root, ROOT / "config", cities, pointer)
    write(marker, pointer)
    keep = {release, pointer.get("previous", {}).get("release")}
    for folder in (root / "releases").iterdir():
        if (
            re.fullmatch("[0-9a-f]{32}", folder.name)
            and folder.is_dir()
            and folder.name not in keep
        ):
            shutil.rmtree(folder)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--audit", action="store_true")
    parser.add_argument("--cutoff", type=date.fromisoformat)
    args = parser.parse_args()
    if args.cutoff and not args.audit:
        parser.error("Historical cutoffs require --audit")

    from pydantic import TypeAdapter

    from backend.main import City

    configured = TypeAdapter(list[City]).validate_json(
        (ROOT / os.getenv("CITY_CONFIG", "config/cities.json")).read_bytes()
    )
    cities = [city.model_dump() for city in configured]
    if not cities or len({c["id"] for c in cities}) != len(cities):
        raise ValueError("Require unique cities")
    try:
        publish(
            ROOT / ("coverage-audit" if args.audit else "data"),
            cities,
            args.audit,
            args.cutoff,
        )
    except ls.SetupError as error:
        parser.exit(1, f"Refresh stopped. {error}\n")
