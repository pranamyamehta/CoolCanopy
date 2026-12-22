"""Aggregate the categorical 10 m map on a projected grid using pixel centres."""

from datetime import UTC, datetime
from itertools import chain

import ee
import numpy as np

from backend.landcover import CLASSES, SOURCE, validate

from . import landsat as ls


def aggregate(tiles, areas):
    counts = {
        k: np.zeros(len(areas) + 1, dtype=np.int64) for k in (*CLASSES, "missing")
    }
    for labels, values in tiles:
        inside = labels != 0
        labels, values = labels[inside], values[inside]
        if not np.isin(
            values, [-9999, 0, *chain.from_iterable(CLASSES.values())]
        ).all():
            raise ValueError("Unknown WorldCover class")
        for key, codes in {**CLASSES, "missing": [-9999, 0]}.items():
            counts[key] += np.bincount(
                labels[np.isin(values, codes)], minlength=len(areas) + 1
            )
    return {
        a["id"]: {k: int(v[i]) for k, v in counts.items()}
        for i, a in enumerate(areas, 1)
    }


def baseline(settings, areas, tiles):
    res = SOURCE["resolution_m"]
    image = ee.ImageCollection(SOURCE["collection"]).first().select("Map").toFloat()
    samples = (
        (labels, ls.pixels(image, settings.grid_crs, x, y, res, labels.shape[0])["Map"])
        for x, y, labels, _ in tiles
    )
    data = {
        "source": SOURCE,
        "classes": CLASSES,
        "grid": settings.grid_crs,
        "boundaries": settings.wards.sha256,
        "counts": aggregate(samples, areas),
        "retrieved": datetime.now(UTC).isoformat(),
    }
    validate(data, settings.model_dump(mode="json"), [a["id"] for a in areas])
    return data
