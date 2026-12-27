"""Identify open-looking patches to inspect, separately from verified sites."""

from collections import defaultdict
from datetime import timedelta
from math import hypot

import ee
import numpy as np
import rasterio
from rasterio.warp import transform, transform_bounds
from shapely.geometry import Point

from backend.candidates import SOURCES

from . import landsat as ls


def screen(bounds, start, stop, timezone):
    region = ee.Geometry.Rectangle(list(bounds), geodesic=False)
    images = (
        ee.ImageCollection(SOURCES[0]["collection"])
        .filterBounds(region)
        .filterDate(
            ee.Date(start.isoformat(), timezone), ee.Date(stop.isoformat(), timezone)
        )
    )
    excluded = ["built", "water", "trees", "crops", "flooded_vegetation"]
    bands = ["grass", *excluded]
    # A fully masked image preserves band names for empty collections.
    empty = ee.Image.constant([0] * len(bands)).rename(bands).toFloat().selfMask()
    images = images.select(bands).merge(ee.ImageCollection([empty]))
    grass = images.select("grass")
    # Default nearest-neighbour sampling on the requested 10 m grid.
    buildings = ee.FeatureCollection(SOURCES[1]["collection"]).filterBounds(region)
    occupied = ee.Image.constant(0).byte().paint(buildings, 1)
    # Do not treat a city without building coverage as empty land.
    has_buildings = ee.Image.constant(buildings.limit(1).size())
    return (
        grass.mean()
        .gte(0.5)
        .And(grass.count().gte(3))
        .And(images.select(excluded).max().reduce(ee.Reducer.max()).lt(0.5))
        .And(has_buildings)
        .And(occupied.eq(0))
        .rename("open")
        .toFloat()
    )


def eligible(mask):
    # Each Landsat cell must pass on all nine aligned 10 m cells.
    h, w = mask.shape
    return (mask == 1).reshape(h // 3, 3, w // 3, 3).all(axis=(1, 3))


def patch_sizes(mask):
    # Only use a single smaller footprint per Landsat pixel. Coordinates
    # for a 20 m square are its true centre, not the 30 m pixel centre.
    clear = mask == 1
    h, w = mask.shape
    full = eligible(mask)
    sizes = np.where(full, 30, np.where(clear[1::3, 1::3], 10, 0))
    offsets = np.zeros((h // 3, w // 3, 2))
    for dy, dx in [(0, 0), (0, 1), (1, 0), (1, 1)]:
        match = sizes == 10
        for i in range(2):
            for j in range(2):
                match &= clear[dy + i :: 3, dx + j :: 3]
        sizes[match] = 20
        offsets[match] = [dx - 0.5, dy - 0.5]
    return sizes, offsets


def shortlist(points, prior=()):
    if not points:
        return []

    def ranks(values):
        ordered = np.sort(values)
        return np.searchsorted(ordered, values, "left") + np.searchsorted(
            ordered, values, "right"
        )

    scores = ranks([p["temperature"] for p in points]) + ranks(
        [-p["ndvi"] for p in points]
    )
    chosen = []
    for i in np.argsort(-scores, kind="stable"):
        p = points[i]
        if all(
            hypot(p["x"] - q["x"], p["y"] - q["y"]) >= 150 for q in [*prior, *chosen]
        ):
            chosen.append(p)
            if len(chosen) + len(prior) == 3:
                break
    return chosen


def generate(folder, boundary, polygons, areas, tiles, crs, cutoff, timezone):
    start = cutoff - timedelta(days=89)
    image = screen(
        transform_bounds(crs, "EPSG:4326", *boundary.bounds),
        start,
        cutoff + timedelta(days=1),
        timezone,
    )
    groups = defaultdict(list)
    for x, y, labels, affine in tiles:
        mask = ls.pixels(image, crs, x, y, 10, ls.SIZE * 3)["open"]
        with rasterio.open(folder / f"{x}_{y}.tif") as src:

            def band(name, src=src):
                return src.read(src.descriptions.index(name) + 1)

            sizes, offsets = patch_sizes(mask)
            valid = (
                (sizes > 0)
                & (labels > 0)
                & (band("temperature_older") == 0)
                & (band("ndvi_older") == 0)
            )
            temp, ndvi = band("temperature"), band("ndvi")
            td, vd = band("temperature_day"), band("ndvi_day")
            for r, c in zip(*np.where(valid), strict=True):
                i = int(labels[r, c]) - 1
                east, north = affine * (int(c) + 0.5, int(r) + 0.5)
                size = int(sizes[r, c])
                dx, dy = offsets[r, c]
                east, north = east + float(dx) * 10, north - float(dy) * 10
                if size == 20 and not polygons[i].contains(Point(east, north)):
                    continue
                groups[i].append(
                    {
                        "sample_m": size,
                        "id": f"{int(east)}_{int(north)}",
                        "x": east,
                        "y": north,
                        "temperature": float(temp[r, c]),
                        "ndvi": float(ndvi[r, c]),
                        "temperature_date": (
                            ls.EPOCH + timedelta(days=int(td[r, c]))
                        ).isoformat(),
                        "ndvi_date": (
                            ls.EPOCH + timedelta(days=int(vd[r, c]))
                        ).isoformat(),
                    }
                )
    rows = {area["id"]: [] for area in areas}
    for i, points in groups.items():
        selected = []
        for size in (30, 20, 10):
            if len(selected) < 3:
                selected.extend(
                    shortlist([p for p in points if p["sample_m"] == size], selected)
                )
        for p in selected:
            x, y = p.pop("x"), p.pop("y")
            if not polygons[i].contains(Point(x, y)):
                continue
            lon, lat = transform(crs, "EPSG:4326", [x], [y])
            rows[areas[i]["id"]].append({**p, "lat": lat[0], "lon": lon[0]})
    return rows, {
        "sources": SOURCES,
        "start": start.isoformat(),
        "end": cutoff.isoformat(),
    }
