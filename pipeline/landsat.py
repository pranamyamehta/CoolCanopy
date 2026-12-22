"""Earth Engine expressions. Dates are inclusive local calendar days."""

import json
import os
from datetime import date, timedelta

import ee
from tenacity import (
    retry,
    retry_if_not_exception_type,
    stop_after_attempt,
    wait_random_exponential,
)

CATALOGS = ["LANDSAT/LC08/C02/T1_L2", "LANDSAT/LC09/C02/T1_L2"]
EPOCH = date(1970, 1, 1)
SIZE = 512
RES = 30
METRICS = ("temperature", "ndvi")


class SetupError(ValueError):
    """Safe, actionable text for the workflow log and notification."""


retry_request = retry(
    retry=retry_if_not_exception_type(SetupError),
    stop=stop_after_attempt(4),
    wait=wait_random_exponential(multiplier=2, max=60),
    reraise=True,
)


def initialize():
    key = os.getenv("EE_SERVICE_ACCOUNT_JSON")
    if not key:
        raise SetupError(
            "Add EE_SERVICE_ACCOUNT_JSON under GitHub Settings → Secrets and variables → Actions. See LANDSAT.md."
        )
    try:
        account = json.loads(key)
        if account["type"] != "service_account" or not account["project_id"]:
            raise ValueError
        credentials = ee.ServiceAccountCredentials(
            account["client_email"], key_data=key
        )
    except (ValueError, TypeError, KeyError, AttributeError):
        raise SetupError(
            "Replace EE_SERVICE_ACCOUNT_JSON with the complete service account JSON key. See LANDSAT.md."
        ) from None
    ee.Initialize(credentials, project=account["project_id"])
    ee.data.setMaxRetries(2)


def windows(cutoff, start, end):
    # Exclusive upper bound. Support seasons spanning New Year.
    try:
        oldest = cutoff.replace(year=cutoff.year - 1)
    except ValueError:
        oldest = cutoff.replace(year=cutoff.year - 1, day=28)
    yield "current", oldest, cutoff + timedelta(days=1)
    for year in range(2021, cutoff.year + 1):
        first = date.fromisoformat(f"{year}-{start}")
        last = date.fromisoformat(f"{year + int(end < start)}-{end}")
        if last <= cutoff:
            yield str(year), first, last + timedelta(days=1)


def measure(image):
    # QA_PIXEL bits 0–5 and 7: fill, dilated cloud, cirrus, cloud,
    # shadow, snow and water. Bit 6 (clear) may be set.
    clear = image.select("QA_PIXEL").bitwiseAnd(0b10111111).eq(0)
    image = image.updateMask(clear.And(image.select("QA_RADSAT").eq(0)))
    thermal = image.select("ST_B10")
    temp = thermal.updateMask(thermal.gt(0)).multiply(0.00341802).add(149 - 273.15)
    red = image.select("SR_B4").multiply(0.0000275).subtract(0.2)
    nir = image.select("SR_B5").multiply(0.0000275).subtract(0.2)
    ndvi = (
        nir.subtract(red)
        .divide(nir.add(red))
        .updateMask(red.gte(0).And(nir.gte(0)).And(nir.add(red).gt(0)))
    )
    return temp.rename("temperature").addBands(ndvi.rename("ndvi")).toFloat()


def composite(collection, ids, current, timezone):
    if not current:
        return collection.map(measure).median()
    indexes = ee.List(ids)

    def dated(image):
        values = measure(image)
        local = ee.Date.parse("yyyy-MM-dd", image.date().format("yyyy-MM-dd", timezone))
        day = local.difference(ee.Date("1970-01-01"), "day")
        source = indexes.indexOf(image.get("system:index")).add(1)
        for name in METRICS:
            # Derive metadata from the measured band so it shares the exact pixel grid and mask.
            zero = values.select(name).multiply(0)
            values = values.addBands(zero.add(day).rename(name + "_day"))
            values = values.addBands(zero.add(source).rename(name + "_scene"))
        return values.toFloat()

    # Last valid pixel wins independently per band, including its matched provenance.
    return collection.sort("system:time_start").map(dated).mosaic()


def query(bounds, first, stop, current, timezone):
    region = ee.Geometry.Rectangle(list(bounds), geodesic=False)
    collection = (
        ee.ImageCollection(CATALOGS[0])
        .merge(ee.ImageCollection(CATALOGS[1]))
        .filterBounds(region)
        .filterDate(
            ee.Date(first.isoformat(), timezone), ee.Date(stop.isoformat(), timezone)
        )
        .filter(ee.Filter.eq("PROCESSING_LEVEL", "L2SP"))
    )
    ids = retry_request(collection.aggregate_array("system:index").getInfo)()
    if not ids or len(set(ids)) != len(ids):
        raise ValueError(f"Missing or ambiguous scenes for {first} to {stop}")
    return composite(collection, ids, current, timezone), ids


@retry_request
def pixels(image, crs, x, y, resolution=RES, size=SIZE):
    request = {
        "expression": image.unmask(-9999, False).toFloat(),
        "fileFormat": "NUMPY_NDARRAY",
        "grid": {
            "crsCode": crs,
            "dimensions": {"width": size, "height": size},
            "affineTransform": {
                "scaleX": resolution,
                "translateX": x,
                "scaleY": -resolution,
                "translateY": y,
                "shearX": 0,
                "shearY": 0,
            },
        },
    }
    try:
        result = ee.data.computePixels(request)
    except ee.EEException as exc:
        if f"Could not parse '{crs}'" in str(exc):
            raise SetupError(
                f"Earth Engine rejected {crs}. Check grid_crs in the city pipeline settings "
                "and select the local WGS84 UTM zone."
            ) from None
        raise
    if result.shape != (size, size):
        raise ValueError("Incomplete tile")
    return result
