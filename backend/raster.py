import io
import json
from datetime import date, timedelta
from math import pi

import numpy as np
import rasterio
from PIL import Image
from rasterio.features import geometry_mask
from rasterio.transform import from_bounds
from rasterio.warp import reproject, transform, transform_bounds, transform_geom
from shapely.geometry import box, shape

EARLY = {"message": "Too early to measure"}


def observation(folder, meta, lon, lat, metric):
    """Resolve one pixel and its own acquisition bands in the release grid."""
    xs, ys = transform("EPSG:4326", meta["crs"], [lon], [lat])
    x, y = xs[0], ys[0]
    for tile in json.loads((folder / "tiles.json").read_bytes()):
        left, bottom, right, top = tile["bounds"]
        if not (left <= x < right and bottom < y <= top):
            continue
        with rasterio.open(folder / tile["file"]) as src:
            bands = [
                src.descriptions.index(metric + suffix) + 1
                for suffix in ("", "_day", "_scene", "_older")
            ]
            sample = next(src.sample([(x, y)], indexes=bands, masked=True))
            if np.ma.is_masked(sample):
                return None
            value, day, index, older = sample
            scenes = json.loads((folder / "metadata.json").read_bytes())["scenes"]
            if not 1 <= index <= len(scenes):
                return None
            observed = date(1970, 1, 1) + timedelta(days=int(day))
            return {
                "value": float(value),
                "observed": observed.isoformat(),
                "age_days": (date.fromisoformat(meta["cutoff"]) - observed).days,
                "cutoff": meta["cutoff"],
                "older": bool(older),
                "scene": scenes[int(index) - 1],
            }
    return None


def render(folder, layer, z, x, y, meta):
    edge = 6378137 * pi
    side = 2 * edge / (2**z)
    left, top = x * side - edge, edge - y * side
    bounds = (left, top - side, left + side, top)
    result = np.full((256, 256), np.nan, dtype="float32")
    for tile in json.loads((folder / "tiles.json").read_bytes()):
        if not box(*bounds).intersects(
            box(*transform_bounds(meta["crs"], "EPSG:3857", *tile["bounds"]))
        ):
            continue
        with rasterio.open(folder / tile["file"]) as src:
            reproject(
                rasterio.band(src, src.descriptions.index(layer) + 1),
                result,
                dst_crs="EPSG:3857",
                dst_transform=from_bounds(*bounds, 256, 256),
                dst_nodata=np.nan,
                init_dest_nodata=False,
            )
    visible = np.isfinite(result)
    if layer.endswith("_day"):
        age = (date.fromisoformat(meta["cutoff"]) - date(1970, 1, 1)).days - result
        scale = age / 366
    elif layer.endswith("_older"):
        visible &= result == 1
        scale = result
    elif layer == "temperature":
        scale = (result - 15) / 40
    else:
        scale = (1 - result) / 2
    colors = np.array([[19, 106, 80], [246, 221, 124], [193, 62, 32]])
    rgba = np.zeros((256, 256, 4), dtype=np.uint8)
    for i in range(3):
        rgba[:, :, i][visible] = np.interp(scale[visible], [0, 0.5, 1], colors[:, i])
    rgba[:, :, 3][visible] = 220
    if layer.endswith("_older"):
        # Align diagonal stripes across adjacent 256 px tiles.
        rows, cols = np.indices(result.shape)
        rgba[visible] = (255, 255, 255, 65)
        rgba[visible & ((rows + cols) % 8 < 2)] = (33, 23, 48, 190)
    buf = io.BytesIO()
    Image.fromarray(rgba).save(buf, format="PNG")
    return buf.getvalue()


def windows(folder, meta, planted):
    before, after = [], []
    for period in meta["periods"]:
        if not period.isdigit():
            continue
        info = json.loads((folder / period / "metadata.json").read_bytes())
        start, end = date.fromisoformat(info["start"]), date.fromisoformat(info["end"])
        if (start.strftime("%m-%d"), end.strftime("%m-%d")) != (
            meta["config"]["season_start"],
            meta["config"]["season_end"],
        ):
            continue
        if end < planted:
            before.append((period, info))
        if start > planted and end <= date.fromisoformat(meta["cutoff"]):
            after.append((period, info))
    if before and after:
        return max(before), min(after)


def change(snapshot, drive):
    if not snapshot.folder or not drive.get("planted_on") or not drive.get("footprint"):
        return EARLY
    try:
        result = compare_seasons(snapshot, drive)
        if "site" in result:
            vegetation = compare_seasons(snapshot, drive, "ndvi")
            if "site" in vegetation:
                result["ndvi"] = vegetation
        return result
    except (FileNotFoundError, rasterio.errors.RasterioIOError):
        return EARLY


def compare_seasons(snapshot, drive, metric="temperature"):
    pair = windows(
        snapshot.folder, snapshot.meta, date.fromisoformat(drive["planted_on"])
    )
    if not pair or pair[0][1]["method"] != pair[1][1]["method"]:
        return EARLY
    crs = snapshot.meta["crs"]
    site = shape(transform_geom("EPSG:4326", crs, drive["footprint"]))
    ring = site.buffer(500).difference(site.buffer(150))
    zones = {"site": site, "surroundings": ring}
    folders = [snapshot.folder / p for p, _ in pair]
    totals = {name: np.zeros(4) for name in zones}
    tiles = json.loads((folders[0] / "tiles.json").read_bytes())
    other = json.loads((folders[1] / "tiles.json").read_bytes())
    if {t["file"]: t["bounds"] for t in tiles} != {
        t["file"]: t["bounds"] for t in other
    }:
        return EARLY
    for tile in tiles:
        if not box(*tile["bounds"]).intersects(site.buffer(500)):
            continue
        arrays = []
        transform = None
        for folder in folders:
            path = folder / tile["file"]
            if not path.exists():
                return EARLY
            with rasterio.open(path) as src:
                if (
                    src.crs is None
                    or src.crs.to_string() != crs
                    or list(src.bounds) != tile["bounds"]
                    or metric not in src.descriptions
                    or (
                        arrays
                        and (src.transform != transform or src.shape != arrays[0].shape)
                    )
                ):
                    return EARLY
                arrays.append(
                    src.read(src.descriptions.index(metric) + 1, masked=True).filled(
                        np.nan
                    )
                )
                transform = src.transform
        a, b = arrays
        for name, geom in zones.items():
            mask = geometry_mask([geom], a.shape, transform, invert=True)
            valid = mask & np.isfinite(a) & np.isfinite(b)
            totals[name] += [
                mask.sum(),
                valid.sum(),
                a[valid].sum(dtype=float),
                b[valid].sum(dtype=float),
            ]
    result = {}
    for name, (total, count, a, b) in totals.items():
        # Require at least one hectare of common observations in each zone.
        if (
            count * snapshot.meta["pixel_metres"] ** 2 < 10000
            or count / total < snapshot.meta["config"]["min_season"]
        ):
            return EARLY
        if metric == "ndvi":
            result[name] = {
                "before": a / count,
                "after": b / count,
                "change": (b - a) / count,
                "coverage": count / total,
            }
            continue
        result[name] = {
            "before_c": a / count,
            "after_c": b / count,
            "change_c": (b - a) / count,
            "delta_t_c": (a - b) / count,
            "matched_pixels": int(count),
            "coverage": count / total,
        }
    if metric == "ndvi":
        return result
    return {
        **result,
        "relative_cooling_c": result["site"]["delta_t_c"]
        - result["surroundings"]["delta_t_c"],
        "difference_in_changes_c": result["site"]["change_c"]
        - result["surroundings"]["change_c"],
        "windows": [[i["start"], i["end"]] for _, i in pair],
        "release": snapshot.publication["release"],
        "note": "Ground surface temperature compared with a 150–500 m ring. This cannot establish the cause of a change.",
    }


def imagery_id(folder, tiles):
    """Hash actual scene assignments, independent of list order and pixel age."""
    import hashlib

    scenes = json.loads((folder / "metadata.json").read_bytes())["scenes"]
    # Scene indices can shift when unused scenes leave the rolling window.
    lookup = np.array(
        [b""] + [hashlib.sha256(s.encode()).digest() for s in scenes], dtype="S32"
    )
    digest = hashlib.sha256()
    for tile in sorted(tiles, key=lambda t: t["file"]):
        digest.update(tile["file"].encode())
        with rasterio.open(folder / tile["file"]) as src:
            for metric in ("temperature", "ndvi"):
                band = src.read(src.descriptions.index(metric + "_scene") + 1)
                valid = band != -9999
                indices = np.where(valid, band, 0).astype(np.int32)
                if np.any(
                    valid
                    & ((indices < 1) | (indices > len(scenes)) | (indices != band))
                ):
                    raise ValueError("Invalid scene assignment")
                digest.update(lookup[indices].tobytes())
    return digest.hexdigest()
