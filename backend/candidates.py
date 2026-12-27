"""Survey leads only. No polygon, land rights or planting capacity inferred."""

import hashlib
import json
from datetime import date

from shapely.geometry import Point, shape

SOURCES = [
    {
        "collection": "GOOGLE/DYNAMICWORLD/V1",
        "url": "https://developers.google.com/earth-engine/datasets/catalog/GOOGLE_DYNAMICWORLD_V1",
        "licence": "CC BY 4.0",
        "credit": "This dataset is produced for the Dynamic World Project by Google in partnership with National Geographic Society and the World Resources Institute. Contains modified Copernicus Sentinel data [2015-present].",
    },
    {
        "collection": "GOOGLE/Research/open-buildings/v3/polygons",
        "url": "https://developers.google.com/earth-engine/datasets/catalog/GOOGLE_Research_open-buildings_v3_polygons",
        "licence": "CC BY 4.0",
        "credit": "Google Open Buildings v3, May 2023",
    },
]


def load(folder):
    return json.loads((folder / "candidates.json").read_bytes())


def validate(folder, meta, wards):
    path = folder / "candidates.json"
    if not path.exists() and "screening" not in meta:
        return  # Older releases have no screening layer.
    info = meta["screening"]
    if (
        hashlib.sha256(path.read_bytes()).hexdigest() != info["sha256"]
        or info["sources"] != SOURCES
        or info["end"] != meta["cutoff"]
        or (date.fromisoformat(info["end"]) - date.fromisoformat(info["start"])).days
        != 89
    ):
        raise ValueError("Invalid survey point manifest")
    rows = load(folder)
    if set(rows) != set(wards):
        raise ValueError("Incomplete survey point coverage")
    seen = set()
    for ward, points in rows.items():
        if not isinstance(points, list) or len(points) > 3:
            raise ValueError("Invalid survey point list")
        if not points:
            continue
        polygon = shape(wards[ward]["geometry"])
        for p in points:
            if (
                p.get("sample_m",30) not in (10,20,30)
                or p["id"] in seen
                or not p["id"]
                or not polygon.contains(Point(p["lon"], p["lat"]))
                or not -125 <= p["temperature"] <= 101
                or not -1 <= p["ndvi"] <= 1
                or any(
                    not info["start"]
                    <= date.fromisoformat(p[key]).isoformat()
                    <= info["end"]
                    for key in ("temperature_date", "ndvi_date")
                )
            ):
                raise ValueError("Invalid or misplaced survey point")
            seen.add(p["id"])
