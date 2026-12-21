"""Reproduce the two checked-in GeoJSONs from the pinned OpenCity export."""

import hashlib
import json
import sys
from pathlib import Path

from shapely import get_parts, make_valid, union_all
from shapely.geometry import mapping, shape

HERE = Path(__file__).resolve().parent
SOURCE_SHA = "53733db2674e9e1283dcc57172945b3b1963d2c25d84e57f571e49d3880af11e"


def save(name, features):
    data = {"type": "FeatureCollection", "features": features}
    # Keep one feature per line to allow review of changes.
    raw = (
        json.dumps(data, ensure_ascii=False, separators=(",", ":"))
        .replace('},{"type":"Feature",', '},\n{"type":"Feature",')
        .encode()
        + b"\n"
    )
    (HERE / name).write_bytes(raw)
    print(name, hashlib.sha256(raw).hexdigest())


def convert(path):
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != SOURCE_SHA:
        raise ValueError("Different upstream file. Review the source before importing.")
    wards, polygons = [], []
    for feature in json.loads(raw)["features"]:
        p = feature["properties"]
        geometry = shape(feature["geometry"])
        if not geometry.is_valid:
            # Node crossing segments at their intersections. Retain all polygonal
            # pieces, including slivers. Retraced lines have no area.
            geometry = union_all(
                [
                    part
                    for part in get_parts(make_valid(geometry))
                    if part.geom_type in ("Polygon", "MultiPolygon")
                ]
            )
        polygons.append(geometry)
        wards.append(
            {
                "type": "Feature",
                "geometry": mapping(geometry),
                "properties": {
                    "id": f"{p['corporation_id']}-{p['ward_id']}",
                    "name": p["ward_name"],
                    "corporation": p["Corporation"],
                    "ward_no": p["ward_id"],
                    "source_id": p["id2"],
                },
            }
        )
    save("gba-wards.geojson", wards)
    save(
        "gba-municipality.geojson",
        [
            {
                "type": "Feature",
                "properties": {"method": "ward union"},
                "geometry": mapping(union_all(polygons)),
            }
        ],
    )


if __name__ == "__main__":
    convert(Path(sys.argv[1]))
