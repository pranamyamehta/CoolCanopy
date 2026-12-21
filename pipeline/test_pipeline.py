from datetime import date, timedelta
from types import SimpleNamespace
from unittest.mock import patch

import ee
import pytest
from ee.apitestcase import ApiTestCase
from tenacity import wait_none

from . import build
from . import landsat as ls


class Expressions(ApiTestCase):
    def test_landsat_expressions(self):
        # Use the SDK's bundled API signatures. No observations are generated.
        images = ee.ImageCollection(ls.CATALOGS[0]).merge(
            ee.ImageCollection(ls.CATALOGS[1])
        )
        latest = ls.composite(images, [], True, "UTC").serialize()
        season = ls.composite(images, [], False, "UTC").serialize()
        for key in ["ST_B10", "SR_B4", "SR_B5", "QA_PIXEL", "QA_RADSAT", "191"]:
            self.assertIn(key, latest)
        self.assertIn("ImageCollection.mosaic", latest)
        self.assertIn("temperature_scene", latest)
        self.assertIn("reduce.median", season)
        self.assertNotIn("mosaic", season)


def test_windows():
    cutoff = date(2024, 2, 29)
    current, *years = ls.windows(cutoff, "12-01", "02-28")
    assert current[1:] == (date(2023, 2, 28), cutoff + timedelta(days=1))
    assert [a for a, _, _ in years] == ["2021", "2022", "2023"]
    assert all(
        first.month == 12 and (stop - timedelta(days=1)).month == 2
        for _, first, stop in years
    )


def test_tile_failure_retries():
    with patch.object(ls.ee.data, "computePixels", side_effect=TimeoutError) as request:
        with pytest.raises(TimeoutError):
            ls.pixels.retry_with(wait=wait_none())(
                request.return_value, build.CRS, 0, 0
            )
        assert request.call_count == 4


def test_missing_recent_coverage_blocks_publication(tmp_path):
    thresholds = SimpleNamespace(min_recent=1, min_total=1)
    row = {"name": "", "temperature": {"coverage": 1, "recent": 0}}
    marker = tmp_path / "latest.json"
    marker.touch()
    with (
        patch.object(
            build,
            "build",
            side_effect=lambda *_: build.validate([row], thresholds, True),
        ),
        pytest.raises(ValueError, match="Poor coverage"),
    ):
        build.publish(tmp_path, [{"id": "unit"}])
    assert marker.read_bytes() == b""
    assert (tmp_path / "failure.json").exists()


def test_empty_tile_preserves_nodata(tmp_path):
    import numpy as np
    import rasterio
    from rasterio.transform import from_origin

    path = tmp_path / "empty.tif"
    empty = np.full((ls.SIZE, ls.SIZE), -9999, dtype="float32")
    build.save_tile(
        path, from_origin(0, 0, ls.RES, ls.RES), dict.fromkeys(ls.METRICS, empty)
    )
    with rasterio.open(path) as src:
        assert src.read(masked=True).mask.all()
        assert src.descriptions == ls.METRICS
        assert src.crs.to_string() == build.CRS


def test_no_substitute_sites(tmp_path):
    assert (
        build.site_rankings(tmp_path, SimpleNamespace(sites=None), None)["rankings"]
        == []
    )


def test_fallback_boundary():
    stop = date(2024, 3, 1)
    cutoff = (stop - ls.EPOCH).days - 1
    assert not build.fallback_mask(cutoff - 90, stop)
    assert build.fallback_mask(cutoff - 91, stop)


def test_audit_never_marks_previous_release_stale(tmp_path):
    marker = tmp_path / "latest.json"
    marker.touch()
    with (
        patch.object(build, "build", side_effect=TimeoutError),
        pytest.raises(TimeoutError),
    ):
        build.publish(tmp_path, [{"id": "unit"}], audit=True)
    assert marker.read_bytes() == b""
    assert not (tmp_path / "failure.json").exists()
