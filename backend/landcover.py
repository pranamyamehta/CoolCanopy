"""Versioned ESA WorldCover baseline, independent of the Landsat time slider."""

from datetime import datetime

SOURCE = {
    "collection": "ESA/WorldCover/v200",
    "name": "ESA WorldCover 2021 v200 · Zanaga et al. (2022)",
    "year": 2021,
    "url": "https://doi.org/10.5281/zenodo.7254221",
    "licence": "CC BY 4.0",
    "licence_url": "https://creativecommons.org/licenses/by/4.0/",
    "resolution_m": 10,
}
CLASSES = {
    "built_up": [50],
    "vegetation": [10, 20, 30, 40, 90, 95, 100],
    "water": [80],
    "other": [60, 70],
}


def validate(data, settings, wards):
    if (
        data["source"] != SOURCE
        or data["classes"] != CLASSES
        or data["boundaries"] != settings["wards"]["sha256"]
        or data["grid"] != settings["grid_crs"]
        or not datetime.fromisoformat(data["retrieved"]).tzinfo
        or set(data["counts"]) != set(wards)
    ):
        raise ValueError("Incompatible land cover baseline")
    for row in data["counts"].values():
        if (
            set(row) != {*CLASSES, "missing"}
            or any(type(n) is not int or n < 0 for n in row.values())
            or not sum(row.values())
            or row["missing"] > (1 - settings["min_total"]) * sum(row.values())
        ):
            raise ValueError("Incomplete land cover measurements")


def shares(row):
    total = sum(row.values())
    measured = total - row["missing"]
    return {
        **{key: row[key] / measured for key in CLASSES},
        "coverage": measured / total,
    }
