"""Public read model. Only the atomic latest.json pointer selects a release."""

import csv
import hashlib
import io
import json
import re
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse
from shapely.geometry import shape

from . import candidates
from .landcover import shares
from .raster import observation, render

PERIOD = Annotated[str, Query(pattern=r"^(current|[0-9]{4})$")]
LIMIT = Annotated[int, Query(ge=1, le=3690)]
OFFSET = Annotated[int, Query(ge=0)]
METRICS = ("temperature", "ndvi")


def read(path):
    return json.loads(path.read_bytes())


@lru_cache(maxsize=16)
def boundaries(folder, city):
    settings = read(folder / f"{city}.pipeline.json")
    source = settings["wards"]
    raw = (folder / source["file"]).read_bytes()
    if hashlib.sha256(raw).hexdigest() != source["sha256"]:
        raise HTTPException(503, "Ward boundary checksum mismatch")
    return settings, {f["properties"]["id"]: f for f in json.loads(raw)["features"]}


def low_vegetation(rows):
    values = sorted(
        r["ndvi"]["mean"]
        for key, r in rows.items()
        if key is not None and r.get("ndvi") and r["ndvi"]["mean"] is not None
    )
    if not values:
        return set()
    cutoff = values[(len(values) - 1) // 10]
    return {
        key
        for key, r in rows.items()
        if key is not None
        and r.get("ndvi")
        and r["ndvi"]["mean"] is not None
        and r["ndvi"]["mean"] <= cutoff
    }


class Snapshot:
    def __init__(self, config: Path, data: Path, city: str, pointer=None):
        self.config, self.data = config, data
        self.city = city
        self.settings, self.wards = boundaries(config, city)
        self.folder = None
        self.publication = {"layers": [], "last_updated": None}
        self.meta = {}
        if not (data / "latest.json").is_file():
            return
        if pointer is None:
            pointer = read(data / "latest.json")
        folder = data / "releases" / pointer["release"] / city
        if not (folder / "metadata.json").is_file():
            return
        meta = read(folder / "metadata.json")
        if meta["config"]["wards"]["sha256"] != self.settings["wards"]["sha256"]:
            raise HTTPException(503, "Release uses different ward boundaries")
        self.meta = meta
        self.folder = folder
        self.publication = {
            **pointer,
            "layers": list(METRICS),
            "periods": meta["periods"],
            "cutoff": meta["cutoff"],
            "stale": pointer.get("upstream_failed", False)
            or (data / ".sync-failed").exists()
            or (data / "failure.json").exists()
            or datetime.now(UTC) - datetime.fromisoformat(pointer["last_updated"])
            > timedelta(days=2),
        }

    def previous(self):
        if "previous" not in self.publication:
            raise HTTPException(404, "No previous release is available")
        prior = Snapshot(
            self.config, self.data, self.city, self.publication["previous"]
        )
        prior.require()
        return prior

    def require(self, period="current"):
        if not self.folder:
            raise HTTPException(503, "No verified satellite release has been published")
        if period not in self.meta["periods"]:
            raise HTTPException(404, "Unknown period")
        return self.folder / period

    def window(self, period):
        if not self.folder:
            return None
        info = read(self.require(period) / "metadata.json")
        return {k: info[k] for k in ("start", "end", "method")}

    def rows(self, period):
        if not self.folder and period == "current":
            return {}
        rows = {a["id"]: a for a in read(self.require(period) / "areas.json")}
        low = low_vegetation(rows)
        for key, row in rows.items():
            if key is not None:
                row["low_vegetation"] = key in low
        if period == "current" and self.meta.get("screening"):
            for key, points in candidates.load(self.folder).items():
                rows[key]["candidates"] = points
        if self.meta.get("land_cover"):
            counts = read(self.folder / "land-cover.json")["counts"]
            for key, counts_row in counts.items():
                rows[key]["land_cover"] = shares(counts_row)
        return rows

    def area(self, identifier, rows):
        if identifier not in self.wards:
            raise HTTPException(404, "Unknown ward")
        return {
            **self.wards[identifier]["properties"],
            "temperature": None,
            "ndvi": None,
            **rows.get(identifier, {}),
        }


def city_snapshot(city_id: str, request: Request):
    if city_id not in request.app.state.cities:
        raise HTTPException(404, "Unknown city")
    snapshot = Snapshot(request.app.state.config, request.app.state.data, city_id)
    snapshot.meta_timezone = request.app.state.cities[city_id].timezone
    return snapshot


S = Annotated[Snapshot, Depends(city_snapshot)]
router = APIRouter(prefix="/api/v1/cities/{city_id}")


@router.get("/layers")
def layers(s: S):
    if not s.folder:
        return s.publication
    return {
        **s.publication,
        "land_cover_source": s.meta.get("land_cover"),
        "backdrop": s.meta.get("backdrop"),
        "screening": s.meta.get("screening"),
        "sites_configured": bool(s.settings.get("sites")),
        "observations": s.rows("current")[None],
        "boundary_version": s.settings["wards"]["sha256"],
        "boundary_source": s.settings["wards"]["publisher"],
        "sources": s.meta["sources"],
        "units": {"temperature": "ground surface temperature (°C)", "ndvi": "unitless"},
        "legend": {"temperature": [15, 55], "ndvi": [-1, 1], "age": "days at cutoff"},
    }


@router.get("/backdrop/{name}")
def backdrop(s: S, name: str, release: str):
    s.require()
    if s.publication["release"] != release:
        raise HTTPException(409, "Map updated. Reload the map.")
    if (
        not any(f["file"] == name for f in s.meta.get("backdrop", {}).get("frames", []))
        or Path(name).name != name
        or not name.endswith(".webp")
    ):
        raise HTTPException(404, "Unknown satellite image")
    return FileResponse(
        s.folder / name,
        media_type="image/webp",
        headers={"Cache-Control": "public, max-age=86400"},
    )


@router.get("/observation")
def point_observation(
    s: S,
    release: str,
    metric: Literal["temperature", "ndvi"],
    lat: Annotated[float, Query(ge=-85.051129, le=85.051129)],
    lon: Annotated[float, Query(ge=-180, le=180)],
):
    folder = s.require()
    if release != s.publication["release"]:
        raise HTTPException(
            409,
            "The map was updated. Load the latest release before checking this spot.",
        )
    return {"observation": observation(folder, s.meta, lon, lat, metric)}


@router.get("/layers/{layer}/tiles/{z}/{x}/{y}")
def tile(
    s: S,
    layer: Literal[
        "temperature",
        "ndvi",
        "temperature_day",
        "ndvi_day",
        "temperature_older",
        "ndvi_older",
    ],
    z: int,
    x: int,
    y: int,
    release: str,
    period: PERIOD = "current",
):
    folder = s.require(period)
    if (
        release != s.publication["release"]
        or not (0 <= z <= 19 and 0 <= x < 2**z and 0 <= y < 2**z)
        or (period != "current" and layer not in METRICS)
    ):
        raise HTTPException(404, "Unknown tile")
    return Response(
        render(folder, layer, z, x, y, s.meta),
        media_type="image/png",
        headers={"Cache-Control": "public, max-age=86400"},
    )


@router.get("/releases/{release}/{asset:path}")
def download(s: S, release: str, asset: str):
    allowed = r"(?:metadata|rankings|sites|land-cover)\.json|(?:current|[0-9]{4})/(?:(?:areas|tiles|metadata)\.json|-?[0-9]+_-?[0-9]+\.tif)"
    if (
        s.folder
        and release == s.publication["release"]
        and re.fullmatch(allowed, asset)
        and (s.folder / asset).is_file()
    ):
        return FileResponse(s.folder / asset)
    raise HTTPException(404, "Unknown release or asset")


@lru_cache(maxsize=8)
def ward_features(config, city):
    _, wards = boundaries(config, city)
    features = []
    for key, ward in wards.items():
        point = shape(ward["geometry"]).representative_point()
        features.append(
            {
                "type": "Feature",
                "geometry": ward["geometry"],
                "properties": {"id": key, "anchor": [point.y, point.x]},
            }
        )
    return json.dumps(
        {"type": "FeatureCollection", "features": features}, separators=(",", ":")
    )


@router.get("/ward-map")
def ward_map(s: S, request: Request, version: str):
    if version != s.settings["wards"]["sha256"]:
        raise HTTPException(409, "Reload to use the latest boundaries")
    return Response(
        ward_features(request.app.state.config, s.city),
        media_type="application/geo+json",
        headers={"Cache-Control": "public, max-age=86400"},
    )


def hottest_wards(rows):
    """Round the top tenth up, keeping exact ties before any filtering or paging."""
    ranked = sorted(
        (
            row
            for key, row in rows.items()
            if key is not None and row["temperature"]["mean"] is not None
        ),
        key=lambda row: (-row["temperature"]["mean"], row["id"]),
    )
    if not ranked:
        return []
    cutoff = ranked[(len(ranked) - 1) // 10]["temperature"]["mean"]
    return [row for row in ranked if row["temperature"]["mean"] >= cutoff]


@router.get("/areas")
def areas(
    s: S,
    q: Annotated[str, Query(max_length=150)] = "",
    period: PERIOD = "current",
    limit: LIMIT = 50,
    offset: OFFSET = 0,
):
    rows = s.rows(period)
    matches = []
    for key, f in s.wards.items():
        p = f["properties"]
        names = [
            key,
            p["name"],
            p.get("corporation", ""),
            p.get("ward_no", ""),
            *p.get("aliases", []),
        ]
        if any(q.strip().casefold() in str(n).casefold() for n in names):
            matches.append(s.area(key, rows))
    return {
        "total": len(matches),
        "municipality": rows.get(None),
        "hotspot_ids": [row["id"] for row in hottest_wards(rows)],
        "items": matches[offset : offset + limit],
        "period": period,
        "window": s.window(period),
        "release": s.publication.get("release"),
    }


@router.get("/areas/{area_id}")
def area(s: S, area_id: str, period: PERIOD = "current"):
    return {
        **s.area(area_id, s.rows(period)),
        "geometry": s.wards[area_id]["geometry"],
        "period": period,
        "window": s.window(period),
        "release": s.publication.get("release"),
    }


@router.get("/compare")
def compare(
    s: S,
    ids: Annotated[list[str], Query(min_length=2, max_length=10)],
    period: PERIOD = "current",
):
    rows = s.rows(period)
    return {
        "period": period,
        "window": s.window(period),
        "release": s.publication.get("release"),
        "areas": [s.area(i, rows) for i in ids],
    }


def seasonal_rows(s: Snapshot, year: str):
    """Exclude rolling data and seasons with a different window or method."""
    config = s.meta["config"]
    start, end = config["season_start"], config["season_end"]
    window = s.window(year)
    if (
        window["start"] != f"{year}-{start}"
        or window["end"] != f"{int(year) + int(end < start)}-{end}"
        or window["end"] > s.meta["cutoff"]
        or window["method"] != "per-pixel median"
    ):
        return {}
    return s.rows(year)


def seasonal_value(rows, key, metric, minimum):
    value = rows.get(key, {}).get(metric)
    if value and value.get("mean") is not None and value["coverage"] >= minimum:
        return value
    return None


def ward_deltas(before, after):
    old_hot, new_hot = [
        {row["id"] for row in hottest_wards(rows)} for rows in (before, after)
    ]
    entered, left = new_hot - old_hot, old_hot - new_hot
    result = []
    for key, row in after.items():
        if key is None:
            continue
        old = before[key]
        result.append(
            {
                "id": key,
                "name": row["name"],
                "partial": any(
                    r[m]["coverage"] < 0.9 for m in METRICS for r in (old, row)
                ),
                "movement": "Entered"
                if key in entered
                else "Left"
                if key in left
                else None,
                **{m: row[m]["mean"] - old[m]["mean"] for m in METRICS},
            }
        )
    return sorted(result, key=lambda r: (r["movement"] or "Unchanged", r["name"]))


def since_update(s):
    def stamp(snapshot):
        p = snapshot.publication
        return {
            "release": p["release"],
            "checked": p["last_updated"],
            "newest": p["images"][s.city]["newest"],
        }

    if "previous" not in s.publication:
        return None
    prior = s.previous()
    same = (
        prior.publication["images"][s.city]["identity"]
        == s.publication["images"][s.city]["identity"]
    )
    return {
        "current": stamp(s),
        "previous": stamp(prior),
        "same": same,
        "wards": [] if same else ward_deltas(prior.rows("current"), s.rows("current")),
    }


@router.get("/insights")
def insights(s: S):
    """Compare ward IDs on the same boundaries within a single release."""
    s.require()
    config = s.meta["config"]
    years = [int(y) for y in s.meta["periods"] if re.fullmatch(r"[0-9]{4}", y)]
    latest = max(years, default=2020)
    trend = []
    endpoints = {}
    for year in range(2021, latest + 1):
        rows = seasonal_rows(s, str(year)) if year in years else {}
        city = seasonal_value(rows, None, "temperature", config["min_season"])
        trend.append({"year": year, "temperature": city})
        if year in (2021, latest):
            endpoints[year] = rows
    changes = []
    if len(endpoints) == 2:
        for key, feature in s.wards.items():
            before, after = [
                seasonal_value(rows, key, "temperature", config["min_season"])
                for rows in (endpoints[2021], endpoints[latest])
            ]
            if before and after:
                changes.append(
                    {
                        "id": key,
                        "name": feature["properties"]["name"],
                        "before": before["mean"],
                        "after": after["mean"],
                        "coverage": min(before["coverage"], after["coverage"]),
                        "change": after["mean"] - before["mean"],
                    }
                )
    return {
        "release": s.publication["release"],
        "last_updated": s.publication["last_updated"],
        "stale": s.publication["stale"],
        "start": config["season_start"],
        "end": config["season_end"],
        "trend": trend,
        "update": since_update(s),
        "total": len(s.wards),
        "changes": sorted(changes, key=lambda item: item["change"]),
    }


@router.get("/ward-insights")
def ward_insights(s: S, ids: Annotated[list[str], Query(min_length=1, max_length=3)]):
    """Read priority and matching seasonal measurements from one release."""
    s.require()
    if len(set(ids)) != len(ids) or any(key not in s.wards for key in ids):
        raise HTTPException(422, "Choose up to three different wards in this city")
    rankings = read(s.folder / "rankings.json")
    ranks = {item["id"]: item["rank"] for item in rankings}
    config = s.meta["config"]
    start, end = config["season_start"], config["season_end"]
    history = []
    for year in sorted(s.meta["periods"]):
        if not re.fullmatch(r"[0-9]{4}", year):
            continue
        rows = seasonal_rows(s, year)
        readings = {}
        for key in ids:
            readings[key] = {}
            for metric in METRICS:
                readings[key][metric] = seasonal_value(
                    rows, key, metric, config["min_season"]
                )
        history.append({"year": year, "readings": readings})
    return {
        "release": s.publication["release"],
        "priority": {key: ranks.get(key) for key in ids},
        "total": len(rankings),
        "history": history,
        "start": start,
        "end": end,
    }


@router.get("/hotspots")
def hotspots(s: S, period: PERIOD = "current", limit: LIMIT = 50, offset: OFFSET = 0):
    s.require(period)
    rows = s.rows(period)
    hot = hottest_wards(rows)
    return {
        "period": period,
        "window": s.window(period),
        "release": s.publication["release"],
        "city_mean_c": rows[None]["temperature"]["mean"],
        "cutoff_c": hot[-1]["temperature"]["mean"] if hot else None,
        "method": "Hottest 10% of wards by average ground surface temperature, rounded up and including ties",
        "total": len(hot),
        "items": hot[offset : offset + limit],
    }


@router.get("/green-cover")
def green(s: S, period: PERIOD = "current", area_id: str | None = None):
    s.require(period)
    rows = s.rows(period)
    row = rows[None] if area_id is None else s.area(area_id, rows)
    return {
        "period": period,
        "window": s.window(period),
        "release": s.publication["release"],
        "area_id": area_id,
        "ndvi": row["ndvi"],
        "green_cover_percent": None,
        "low_vegetation_ids": sorted(low_vegetation(rows)),
        "land_cover": row.get("land_cover"),
        "land_cover_source": s.meta.get("land_cover"),
        "note": "Low vegetation marks the lowest 10% of ward NDVI including ties. Historical land cover is a separate baseline.",
    }


@router.get("/priorities")
def priorities(s: S, limit: LIMIT = 50, offset: OFFSET = 0):
    s.require()
    rows = read(s.folder / "rankings.json")
    observations = s.rows("current")
    for item in rows[offset : offset + limit]:
        item["observations"] = observations[item["id"]]
    return {
        "release": s.publication["release"],
        "method": s.meta["ranking"],
        "version": s.meta["version"],
        "total": len(rows),
        "items": rows[offset : offset + limit],
    }


@router.get("/sites")
def sites(s: S, limit: LIMIT = 50, offset: OFFSET = 0):
    if not s.settings.get("sites"):
        return {
            "rankings": [],
            "total": 0,
            "release": s.publication.get("release"),
            "reason": "No verified planting site polygons",
        }
    s.require()
    result = read(s.folder / "sites.json")
    return {
        **result,
        "total": len(result["rankings"]),
        "rankings": result["rankings"][offset : offset + limit],
        "release": s.publication["release"],
        "method": "Equal weight for hotter ground surfaces and lower vegetation (NDVI) among verified sites. Check the land and get permission before planting.",
        "version": s.meta["version"],
    }


@router.get("/sources")
def sources(s: S):
    return {
        "boundaries": {k: s.settings[k] for k in ("municipality", "wards")},
        "satellite": s.meta or None,
    }


@router.get("/exports")
def export(
    s: S,
    period: PERIOD = "current",
    format: Literal["csv", "geojson"] = "csv",
    previous: bool = False,
    release: str | None = None,
    ids: Annotated[list[str] | None, Query(max_length=500)] = None,
):
    if previous:
        s = s.previous()
    if release and release != s.publication.get("release"):
        raise HTTPException(
            409, "Map data changed. Refresh the page before downloading."
        )
    rows = s.rows(period)
    fields = []
    window = s.window(period) or {}
    source = s.settings["wards"]
    for key in ids or s.wards:
        a = s.area(key, rows)
        flat = {
            "id": key,
            "name": a["name"],
            "period": period,
            "release": s.publication.get("release"),
            "updated": s.publication.get("last_updated"),
            "newest_image": s.publication.get("images", {})
            .get(s.city, {})
            .get("newest")
            if period == "current"
            else None,
            "cutoff": s.meta.get("cutoff"),
            "window_start": window.get("start"),
            "window_end": window.get("end"),
            "method": window.get("method"),
            "temperature_unit": "ground surface temperature (°C)",
            "ndvi_unit": "unitless vegetation index",
            "boundary_publisher": source["publisher"],
            "boundary_vintage": source["vintage"],
            "boundary_retrieved": source["retrieved"],
            "boundary_version": source["sha256"],
            "boundary_source": source["url"],
            "processing_version": s.meta.get("version"),
            "pixel_metres": s.meta.get("pixel_metres"),
            "satellite_retrieved": s.meta.get("retrieved"),
            "satellite_licences": "; ".join(
                x["licence"] for x in s.meta.get("sources", [])
            ),
            "licence": s.settings["wards"]["licence"],
            "satellite_sources": " ".join(x["url"] for x in s.meta.get("sources", [])),
        }
        for metric in METRICS:
            for k, v in (a[metric] or {}).items():
                flat[metric + "_" + k] = v
        flat["low_vegetation_bottom_decile"] = a.get("low_vegetation")
        if a.get("land_cover"):
            flat.update(
                {"land_cover_" + k + "_fraction": v for k, v in a["land_cover"].items()}
            )
            flat.update({"land_cover_" + k: v for k, v in s.meta["land_cover"].items()})
        fields.append(flat)
    if format == "geojson":
        return {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "properties": f,
                    "geometry": s.wards[f["id"]]["geometry"],
                }
                for f in fields
            ],
        }
    output = io.StringIO()
    writer = csv.DictWriter(
        output, fieldnames=list(dict.fromkeys(k for row in fields for k in row))
    )
    writer.writeheader()
    for row in fields:
        writer.writerow(
            {
                k: (
                    "'" + v
                    if isinstance(v, str)
                    and v.lstrip().startswith(("=", "-", "+", "@"))
                    else v
                )
                for k, v in row.items()
            }
        )
    return Response(
        output.getvalue(),
        media_type="text/csv",
        headers={
            "Content-Disposition": "attachment; filename=previous.csv"
            if previous
            else "attachment; filename=areas.csv"
        },
    )


@router.get("/field-guide/{ward}")
def field_guide(s: S, ward: str):
    if ward not in s.wards:
        raise HTTPException(404, "Unknown ward")
    geometry = shape(s.wards[ward]["geometry"])
    point = geometry.representative_point()
    guide = s.config / f"{s.city}.species.json"
    return {
        "lat": point.y,
        "lon": point.x,
        "bounds": geometry.bounds,
        "species": read(guide) if guide.exists() else [],
        "geometry": s.wards[ward]["geometry"],
    }
