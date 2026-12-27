"""True-colour context, separate from scientific measurements."""

from datetime import timedelta

import ee
import numpy as np
from PIL import Image, ImageFilter
from rasterio.enums import Resampling
from rasterio.transform import array_bounds
from rasterio.warp import calculate_default_transform, reproject, transform_bounds

from . import landsat as ls

COLLECTION = "COPERNICUS/S2_SR_HARMONIZED"


def composite(bounds, start, stop, tz):
    def clear(image):
        scl = image.select("SCL")
        return image.select(["B4", "B3", "B2"]).updateMask(scl.gte(4).And(scl.lte(6)))

    return (
        ee.ImageCollection(COLLECTION)
        .filterBounds(ee.Geometry.Rectangle(list(bounds), geodesic=False))
        .filterDate(ee.Date(start.isoformat(), tz), ee.Date(stop.isoformat(), tz))
        .map(clear)
        .median()
        .visualize(min=0, max=3200, gamma=1.25)
        .rename(["vis_red", "vis_green", "vis_blue"])
        .toFloat()
    )


def encode(tile, affine, crs, path):
    src = np.stack([tile["vis_" + c] for c in ("red", "green", "blue")])
    h, w = src.shape[1:]
    transform = affine @ affine.scale(1 / 3, 1 / 3)
    target, width, height = calculate_default_transform(
        crs, "EPSG:3857", w, h, *array_bounds(h, w, transform)
    )
    rgba = np.zeros((4, height, width), dtype=np.uint8)
    data = np.concatenate(
        (np.clip(src, 0, 255), [(src >= 0).all(axis=0) * 255])
    ).astype("uint8")
    reproject(
        data,
        rgba,
        src_transform=transform,
        src_crs=crs,
        dst_transform=target,
        dst_crs="EPSG:3857",
        src_alpha=4,
        dst_alpha=4,
        resampling=Resampling.cubic,
    )
    if not rgba[3].any():
        return None
    # Gentle local contrast for display only. Never sharpen the coverage mask.
    image = Image.fromarray(rgba.transpose(1, 2, 0))
    enhanced = image.convert("RGB").filter(
        ImageFilter.UnsharpMask(radius=1.2, percent=65, threshold=4)
    )
    enhanced.putalpha(image.getchannel("A"))
    enhanced.save(path, quality=95, method=5)
    return transform_bounds(
        "EPSG:3857", "EPSG:4326", *array_bounds(height, width, target)
    )


def generate(base, boundary, tiles, crs, cutoff, tz):
    start = cutoff - timedelta(days=89)
    image = composite(
        transform_bounds(crs, "EPSG:4326", *boundary.bounds),
        start,
        cutoff + timedelta(days=1),
        tz,
    )
    frames = []
    for x, y, _, affine in tiles:
        tile = ls.pixels(image, crs, x, y, 10, ls.SIZE * 3)
        name = f"rgb-{x}-{y}.webp"
        bounds = encode(tile, affine, crs, base / name)
        if bounds:
            frames.append({"file": name, "bounds": bounds})
    if not frames:
        raise ValueError("No clear Sentinel-2 imagery for this release")
    return {
        "collection": COLLECTION,
        "start": str(start),
        "end": str(cutoff),
        "frames": frames,
        "credit": f"Contains modified Copernicus Sentinel data {start.year}–{cutoff.year}",
        "source": "https://developers.google.com/earth-engine/datasets/catalog/COPERNICUS_S2_SR_HARMONIZED",
        "licence": "Copernicus free, full and open access",
    }
