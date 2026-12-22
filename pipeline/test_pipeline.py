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


@pytest.fixture
def grid_crs():
    import json

    city = json.loads((build.ROOT / "config/cities.json").read_bytes())[0]
    return build.load_settings(
        build.ROOT / "config" / (city["id"] + ".pipeline.json"), audit=True
    ).grid_crs


def test_tile_failure_retries(grid_crs):
    with patch.object(ls.ee.data, "computePixels", side_effect=TimeoutError) as request:
        with pytest.raises(TimeoutError):
            ls.pixels.retry_with(wait=wait_none())(request.return_value, grid_crs, 0, 0)
        assert request.call_count == 4


def test_missing_recent_coverage_blocks_publication(tmp_path):
    thresholds = SimpleNamespace(min_recent=1, min_total=1)
    row = {"name": "", "temperature": {"coverage": 1, "recent": 0}}
    marker = tmp_path / "latest.json"
    previous = b'{"release":"previous","last_updated":"2026-01-01T00:00:00Z"}'
    marker.write_bytes(previous)
    with (
        patch.object(
            build,
            "build",
            side_effect=lambda *_: build.validate([row], thresholds, True),
        ),
        pytest.raises(ValueError, match="Poor coverage"),
    ):
        build.publish(tmp_path, [{"id": "unit"}])
    assert marker.read_bytes() == previous
    assert (tmp_path / "failure.json").exists()


def test_empty_tile_preserves_nodata(tmp_path, grid_crs):
    import numpy as np
    import rasterio
    from rasterio.transform import from_origin

    path = tmp_path / "empty.tif"
    empty = np.full((ls.SIZE, ls.SIZE), -9999, dtype="float32")
    build.save_tile(
        path,
        from_origin(0, 0, ls.RES, ls.RES),
        dict.fromkeys(ls.METRICS, empty),
        grid_crs,
    )
    with rasterio.open(path) as src:
        assert src.read(masked=True).mask.all()
        assert src.descriptions == ls.METRICS
        assert src.crs.to_string() == grid_crs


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


def test_configured_ward_coverage_and_season():
    import json

    import numpy as np

    for city in json.loads((build.ROOT / "config/cities.json").read_bytes()):
        path = build.ROOT / "config" / (city["id"] + ".pipeline.json")
        settings = build.load_settings(path, audit=True)
        extent, polygons, areas = build.geometry(settings)
        labels = set()
        for _, _, tile, _ in build.grid(extent, polygons):
            labels.update(np.unique(tile))
        assert set(range(1, len(areas) + 1)) <= labels
        assert len({a["id"] for a in areas}) == len(areas)
        if settings.expected_wards:
            assert len(areas) == settings.expected_wards


def test_first_configured_season():
    import json

    city = json.loads((build.ROOT / "config/cities.json").read_bytes())[0]
    path = build.ROOT / "config" / (city["id"] + ".pipeline.json")
    settings = build.load_settings(path, audit=True)
    windows = list(
        ls.windows(date(2026, 5, 31), settings.season_start, settings.season_end)
    )
    assert windows[1:] == [
        (str(year), date(year, 3, 1), date(year, 6, 1)) for year in range(2021, 2027)
    ]


def test_unset_thresholds_allow_only_audit(tmp_path):
    import json

    city = json.loads((build.ROOT / "config/cities.json").read_bytes())[0]
    config = json.loads(
        (build.ROOT / "config" / (city["id"] + ".pipeline.json")).read_bytes()
    )
    config["min_total"] = None
    path = tmp_path / "unconfigured.json"
    path.write_text(json.dumps(config))
    build.load_settings(path, audit=True)
    with pytest.raises(ls.SetupError, match="Measure coverage only"):
        build.load_settings(path, audit=False)


def test_missing_settings_explain_the_fix(tmp_path):
    path = tmp_path / "missing.pipeline.json"
    path.write_text(
        '{"municipality":null,"wards":null,"season_start":null,"season_end":null}'
    )
    with pytest.raises(ls.SetupError) as exc:
        build.load_settings(path, audit=True)
    for field in ["municipality", "wards", "season_start", "season_end", "LANDSAT.md"]:
        assert field in str(exc.value)


def test_service_account_setup(monkeypatch):
    monkeypatch.delenv("EE_SERVICE_ACCOUNT_JSON", raising=False)
    with pytest.raises(ls.SetupError, match="Add EE_SERVICE_ACCOUNT_JSON"):
        ls.initialize()
    monkeypatch.setenv("EE_SERVICE_ACCOUNT_JSON", "{}")
    with pytest.raises(ls.SetupError, match="Replace EE_SERVICE_ACCOUNT_JSON"):
        ls.initialize()


def test_rejected_projection_stops_after_first_request():
    crs = "EPSG:6933"
    with patch.object(
        ls.ee.data,
        "computePixels",
        side_effect=ee.EEException(f"Could not parse '{crs}'"),
    ) as request:
        with pytest.raises(ls.SetupError, match="grid_crs"):
            ls.pixels.retry_with(wait=wait_none())(request.return_value, crs, 0, 0)
        assert request.call_count == 1


def test_request_grid_matches_ward_raster(grid_crs):
    from rasterio.crs import CRS
    from rasterio.transform import from_origin

    assert CRS.from_string(grid_crs).linear_units == "metre"
    with patch.object(ls.ee.data, "computePixels") as request:
        request.return_value.shape = (ls.SIZE, ls.SIZE)
        ls.pixels(request.return_value, grid_crs, ls.RES, -ls.RES)
        grid = request.call_args.args[0]["grid"]
        assert grid["crsCode"] == grid_crs
        assert grid["affineTransform"] == dict(
            zip(
                ("scaleX", "shearX", "translateX", "shearY", "scaleY", "translateY"),
                tuple(from_origin(ls.RES, -ls.RES, ls.RES, ls.RES))[:6],
                strict=True,
            )
        )


def test_rotation_keeps_one_previous_only_after_validation(tmp_path):
    import json

    marker = tmp_path / "latest.json"
    folders = tmp_path / "releases"

    def staging(city, base, *_):
        (base / "measurement").write_text(base.parent.name)

    with (
        patch.object(build, "build", staging),
        patch("backend.releases.validate") as verify,
    ):

        def publish():
            build.publish(tmp_path, [{"id": "unit"}])
            return json.loads(marker.read_bytes())

        first = publish()
        assert "previous" not in first
        second = publish()
        assert second["previous"] == first
        verify.side_effect = ValueError("invalid")
        with pytest.raises(ValueError, match="invalid"):
            publish()
        assert json.loads(marker.read_bytes()) == second
        for pointer in (first, second):
            key = pointer["release"]
            assert (folders / key / "unit/measurement").read_text() == key
        verify.side_effect = None
        third = publish()
        assert third["previous"]["release"] == second["release"]
        assert "previous" not in third["previous"]
        assert {d.name for d in folders.iterdir()} == {
            second["release"],
            third["release"],
        }
        assert not (tmp_path / "failure.json").exists()


def test_imagery_uses_selected_scenes_not_indices_or_catalog(tmp_path, grid_crs):
    import numpy as np
    from rasterio.transform import from_origin

    from backend.raster import imagery_id

    tiles = [{"file": "0_0.tif"}]

    def fingerprint(scenes, index, ndvi):
        build.write(tmp_path / "metadata.json", {"scenes": scenes})
        build.save_tile(
            tmp_path / "0_0.tif",
            from_origin(0, 10, 1, 1),
            {
                "temperature_scene": np.full((ls.SIZE, ls.SIZE), index),
                "ndvi_scene": np.full((ls.SIZE, ls.SIZE), ndvi),
            },
            grid_crs,
        )
        return imagery_id(tmp_path, tiles)

    original = fingerprint(["a", "b"], 1, 2)
    assert original == fingerprint(["unused", "b", "a"], 3, 2)
    assert original != fingerprint(["a", "b"], 1, 1)
    assert original != fingerprint(["a", "b"], 2, 2)


class WorldCover(ApiTestCase):
    def test_tile_contract_and_shares(self):
        import json

        import numpy as np

        from backend.landcover import shares, validate

        from .cover import baseline

        city = json.loads((build.ROOT / "config/cities.json").read_bytes())[0]
        settings = build.load_settings(
            build.ROOT / "config" / (city["id"] + ".pipeline.json"), False
        )
        tile = np.zeros((4, 4), dtype=[("Map", "f4")])
        tile["Map"] = [
            [50, 50, 80, 80],
            [10, 20, 30, 40],
            [90, 95, 100, 60],
            [70, -9999, 0, 50],
        ]
        labels = np.ones((4, 4), dtype=int)
        labels[3, 3] = 0
        with patch.object(ls.ee.data, "computePixels", return_value=tile) as request:
            data = baseline(settings, [{"id": "test"}], [(0, 0, labels, None)])
        payload = request.call_args.args[0]
        self.assertIn("ESA/WorldCover/v200", payload["expression"].serialize())
        self.assertEqual(payload["grid"]["affineTransform"]["scaleX"], 10)
        row = data["counts"]["test"]
        self.assertEqual(
            row, {"built_up": 2, "water": 2, "vegetation": 7, "other": 2, "missing": 2}
        )
        self.assertAlmostEqual(shares(row)["vegetation"], 7 / 13)
        self.assertAlmostEqual(shares(row)["coverage"], 13 / 15)
        row["missing"] = 20
        with self.assertRaises(ValueError):
            validate(data, settings.model_dump(mode="json"), ["test"])


def test_unrecognised_land_class_fails():
    import numpy as np

    from .cover import aggregate

    with pytest.raises(ValueError, match="Unknown WorldCover"):
        aggregate([(np.array([1]), np.array([11]))], [{"id": "a"}])
