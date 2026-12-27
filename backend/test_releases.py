"""Run the optional branch contract test with TEST_MAP_REPOSITORY set."""

import math
import os
from datetime import date, timedelta
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from . import releases
from .main import ROOT, create_app
from .maps import METRICS, Snapshot, read
from .raster import EARLY, change


def test_failed_download_preserves_pointer(tmp_path):
    marker = tmp_path / "latest.json"
    marker.write_text('{"release":"previous"}')
    before = marker.read_bytes()
    with patch.object(releases, "git", side_effect=TimeoutError):
        assert not releases.refresh(tmp_path, ROOT / "config", [], "offline")
    assert marker.read_bytes() == before
    assert (tmp_path / ".sync-failed").exists()


def test_invalid_observation_rejected(tmp_path):
    (tmp_path / "metadata.json").write_text('{"start":"2025-01-01","end":"2026-01-01"}')
    (tmp_path / "areas.json").write_text(
        '[{"id":null,"temperature":{"mean":1,"recent":1,"coverage":1,"first":"2025-12-31","last":"2025-01-01"}}]'
    )
    with pytest.raises(ValueError, match="observation dates"):
        releases.check_period(
            tmp_path, {}, {"min_recent": 0.8, "min_total": 0.85}, True
        )


def test_missing_season_tiles_return_early(tmp_path):
    config = ROOT / "config"
    city = read(config / "cities.json")[0]["id"]
    settings, wards = releases.boundaries(config, city)
    snapshot = SimpleNamespace(folder=tmp_path, meta={"crs": settings["grid_crs"]})
    mask = {
        "footprint": next(iter(wards.values()))["geometry"],
        "planted_on": "2022-01-01",
    }
    seasons = [(year, {"method": "per-pixel median"}) for year in ("2021", "2022")]
    with patch("backend.raster.windows", return_value=seasons):
        assert change(snapshot, mask) == EARLY


@pytest.mark.skipif(
    not os.getenv("TEST_MAP_REPOSITORY"), reason="requires published map-data branch"
)
def test_published_branch(tmp_path):
    source = os.environ["TEST_MAP_REPOSITORY"]
    config = ROOT / "config"
    app = create_app(
        config / "cities.json",
        tmp_path,
        f"sqlite:///{tmp_path / 'test.db'}",
        source=source,
    )
    with TestClient(app) as client:
        for city in app.state.cities:
            root = "/api/v1/cities/" + city
            layers = client.get(root + "/layers").json()
            snapshot = Snapshot(config, tmp_path, city)
            check_observations(client, root, snapshot)
            assert (
                layers["release"]
                and len(snapshot.wards) == snapshot.settings["expected_wards"]
            )
            for period in layers["periods"]:
                result = client.get(
                    root + "/areas", params={"period": period, "limit": 3690}
                ).json()
                assert len(result["items"]) == result["total"] == len(snapshot.wards)
                assert result["window"]["start"] <= result["window"]["end"]
                original = snapshot.rows(period)
                for area in result["items"]:
                    key = area["id"]
                    if period == "current":
                        detail = client.get(root + "/areas/" + key).json()
                    for m in METRICS:
                        values = area[m]
                        assert values == original[key][m] and math.isfinite(
                            values["mean"]
                        )
                        if period == "current":
                            assert detail[m] == values
                            assert date.fromisoformat(
                                values["first"]
                            ) <= date.fromisoformat(values["last"])
            summary = client.get(root + "/insights").json()
            assert summary["release"] == layers["release"]
            years = sorted(p for p in layers["periods"] if p.isdigit())
            assert [str(t["year"]) for t in summary["trend"]] == years
            for point in summary["trend"]:
                assert (
                    point["temperature"]
                    == snapshot.rows(str(point["year"]))[None]["temperature"]
                )
            if len(years) > 1:
                first, last = snapshot.rows(years[0]), snapshot.rows(years[-1])
                assert [r["change"] for r in summary["changes"]] == sorted(
                    last[k]["temperature"]["mean"] - first[k]["temperature"]["mean"]
                    for k in snapshot.wards
                )
            ids = list(snapshot.wards)[:3]
            insights = client.get(root + "/ward-insights", params={"ids": ids}).json()
            assert insights["release"] == layers["release"]
            ranks = {
                r["id"]: r["rank"] for r in read(snapshot.folder / "rankings.json")
            }
            assert insights["priority"] == {k: ranks[k] for k in ids}
            for item in insights["history"]:
                assert item["year"] != "current"
                rows = snapshot.rows(item["year"])
                for key in ids:
                    assert item["readings"][key] == {m: rows[key][m] for m in METRICS}
            assert len(insights["history"]) == len(layers["periods"]) - 1
            for invalid in (ids + ids[:1], ids[:1] * 2, ["unknown"]):
                assert (
                    client.get(
                        root + "/ward-insights", params={"ids": invalid}
                    ).status_code
                    == 422
                )
            assert client.get(root + "/exports?release=old").status_code == 409
            assert client.get(root + "/priorities").json()["total"] == len(
                snapshot.wards
            )
            assert (
                client.get(root + "/green-cover").json()["ndvi"]
                == layers["observations"]["ndvi"]
            )
            for path in ("/hotspots", "/sites", "/sources", "/exports"):
                assert client.get(root + path).status_code == 200
            # Use published polygons as test masks only. No drive is registered.
            seasons = layers["periods"][1:]
            if len(seasons) >= 2:
                planted = read(snapshot.folder / seasons[0] / "metadata.json")["end"]

                day = (date.fromisoformat(planted) + timedelta(days=1)).isoformat()
                for ward in snapshot.wards.values():
                    mask = {"footprint": ward["geometry"], "planted_on": day}
                    result = change(snapshot, mask)
                    if result != EARLY:
                        break
                for zone in ("site", "surroundings"):
                    r = result[zone]
                    assert r["delta_t_c"] == pytest.approx(r["before_c"] - r["after_c"])
                for zone in ("site", "surroundings"):
                    ndvi = result["ndvi"][zone]
                    assert ndvi["change"] == pytest.approx(
                        ndvi["after"] - ndvi["before"]
                    )
                assert result["relative_cooling_c"] == pytest.approx(
                    -result["difference_in_changes_c"]
                )
                assert result["difference_in_changes_c"] == pytest.approx(
                    result["site"]["change_c"] - result["surroundings"]["change_c"]
                )
                assert (
                    change(snapshot, dict(mask, planted_on=layers["cutoff"])) == EARLY
                )
            # Losing network access must not discard the last verified measurements.
            with patch.object(releases, "git", side_effect=TimeoutError):
                assert not releases.refresh(tmp_path, config, app.state.cities, source)
            stale = client.get(root + "/layers").json()
            assert stale["stale"] and stale["release"] == layers["release"]
            assert stale["last_updated"] == layers["last_updated"]
            assert releases.refresh(tmp_path, config, app.state.cities, source)
            assert not (tmp_path / ".sync-failed").exists()


def check_observations(client, root, snapshot):
    # Locate actual samples in the verified release rather than assuming any
    # particular point has coverage or that both bands share a clear date.
    import numpy as np
    import rasterio
    from rasterio.warp import transform

    folder = snapshot.folder / "current"
    release = snapshot.publication["release"]
    cutoff = date.fromisoformat(snapshot.meta["cutoff"])
    scenes = read(folder / "metadata.json")["scenes"]
    for metric in METRICS:
        checked = set()
        for tile in read(folder / "tiles.json"):
            with rasterio.open(folder / tile["file"]) as src:
                data = src.read(src.descriptions.index(metric + "_older") + 1)
                for flag in (0, 1):
                    if flag in checked or not (data == flag).any():
                        continue
                    row, col = np.unravel_index((data == flag).argmax(), data.shape)
                    x, y = src.xy(row, col)
                    lon, lat = transform(src.crs, "EPSG:4326", [x], [y])
                    params = {
                        "release": release,
                        "metric": metric,
                        "lat": lat[0],
                        "lon": lon[0],
                    }
                    response = client.get(root + "/observation", params=params)
                    assert "no-store" in response.headers["Cache-Control"]
                    pixel = response.json()["observation"]
                    assert (
                        pixel["value"]
                        == src.read(src.descriptions.index(metric) + 1)[row, col]
                    )
                    assert pixel["scene"] in scenes
                    assert (
                        pixel["age_days"]
                        == (cutoff - date.fromisoformat(pixel["observed"])).days
                    )
                    assert pixel["older"] == bool(flag) == (pixel["age_days"] > 90)
                    checked.add(flag)
            if len(checked) == 2:
                break
        assert 0 in checked
        # Even a valid measured point conflicts if the page has the old release.
        prior = snapshot.publication.get("previous", {}).get("release", "old")
        conflict = client.get(
            root + "/observation", params={**params, "release": prior}
        )
        assert conflict.status_code == 409
        assert "latest release" in conflict.json()["detail"]
        # A current request outside the published grid has no measurement.
        tiles = read(folder / "tiles.json")
        outside = max(tile["bounds"][2] for tile in tiles) + 100
        lon, lat = transform(snapshot.meta["crs"], "EPSG:4326", [outside], [y])
        empty = client.get(
            root + "/observation", params={**params, "lat": lat[0], "lon": lon[0]}
        )
        assert empty.status_code == 200 and empty.json() == {"observation": None}
    assert (
        client.get(root + "/observation", params={**params, "lat": 91}).status_code
        == 422
    )


def test_ward_changes_include_ties_and_partial_data():
    from .maps import ward_deltas

    def row(key, temp, ndvi, coverage=1):
        return {
            "id": key,
            "name": key,
            "temperature": {"mean": temp, "coverage": coverage},
            "ndvi": {"mean": ndvi, "coverage": 1},
        }

    before = {
        "a": row("a", 35, 0.3),
        "b": row("b", 35, 0.2),
        "c": row("c", 34, 0.4, 0.89),
    }
    after = {"a": row("a", 36, 0.2), "b": row("b", 34, 0.4), "c": row("c", 36, 0.3)}
    changes = {r["id"]: r for r in ward_deltas(before, after)}
    assert changes["a"]["movement"] is None
    assert changes["b"]["movement"] == "Left"
    assert changes["b"]["temperature"] == -1
    assert changes["c"]["movement"] == "Entered"
    assert changes["c"]["ndvi"] == pytest.approx(-0.1)
    assert changes["c"]["partial"]


@pytest.mark.skipif(
    not os.getenv("TEST_MAP_REPOSITORY"), reason="requires published map-data branch"
)
def test_repeat_release_and_csv(tmp_path):
    import csv
    import json
    import shutil
    from uuid import uuid4

    config = ROOT / "config"
    app = create_app(
        config / "cities.json",
        tmp_path,
        "sqlite://",
        source=os.environ["TEST_MAP_REPOSITORY"],
    )
    with TestClient(app) as client:
        city = next(iter(app.state.cities))
        path = "/api/v1/cities/" + city
        marker = tmp_path / "latest.json"
        old = read(marker)
        old.pop("previous", None)
        marker.write_text(json.dumps(old))
        assert client.get(path + "/insights").json()["update"] is None
        assert client.get(path + "/exports?previous=true").status_code == 404
        new = dict(old, release=uuid4().hex, previous=old)
        folders = tmp_path / "releases"
        shutil.copytree(folders / old["release"], folders / new["release"])
        marker.write_text(json.dumps(new))
        result = client.get(path + "/insights").json()["update"]
        assert result["same"] and not result["wards"]
        assert result["current"]["newest"] == result["previous"]["newest"]
        url = path + "/exports?previous=true&release="
        assert client.get(url + new["release"]).status_code == 409
        rows = list(csv.DictReader(client.get(url + old["release"]).text.splitlines()))
        expected = Snapshot(config, tmp_path, city).previous().rows("current")
        assert len(rows) == len(expected) - 1
        for row in rows:
            assert row["release"] == old["release"]
            assert row["updated"] == old["last_updated"]
            assert float(row["ndvi_mean"]) == expected[row["id"]]["ndvi"]["mean"]
