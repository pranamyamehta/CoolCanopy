"""Isolated request tests. Never create records in the app database."""

import os
from datetime import date
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from . import auth
from .main import ROOT, create_app


@pytest.fixture
def api(tmp_path):
    url = os.getenv("TEST_DATABASE_URL") or f"sqlite:///{tmp_path / 'test.sqlite3'}"
    app = create_app(ROOT / "config/cities.json", tmp_path, url)
    with TestClient(app) as client:
        city = client.get("/api/v1/cities").json()[0]["id"]
        yield client, "/api/v1/cities/" + city


def test_area_contract(api):
    client, root = api
    result = client.get(root + "/areas?limit=2").json()
    assert result["total"] >= 2
    a, b = result["items"]
    assert a["temperature"] is None
    assert client.get(root + "/areas/" + a["id"]).json()["geometry"]["type"] in (
        "Polygon",
        "MultiPolygon",
    )
    assert client.get(root + "/areas", params={"q": a["name"]}).json()["total"] >= 1
    params = {"ids": [a["id"], b["id"]]}
    assert len(client.get(root + "/compare", params=params).json()["areas"]) == 2
    assert len(client.get(root + "/exports", params=params).text.splitlines()) == 3
    assert (
        len(
            client.get(
                root + "/exports", params={**params, "format": "geojson"}
            ).json()["features"]
        )
        == 2
    )
    for path in ("/hotspots", "/green-cover", "/priorities"):
        assert client.get(root + path).status_code == 503
    assert client.get(root + "/sites").json()["rankings"] == []
    assert client.get(root + "/areas/unknown").status_code == 404


def test_google(api, monkeypatch):
    client, root = api
    assert client.get(root + "/me/drives").status_code == 401
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "test-client")
    monkeypatch.setenv("ADMIN_EMAILS", " OTHER@example.org, ADMIN@example.org ")
    claims = {"sub": "test", "email": "admin@example.org", "email_verified": True}

    def verify(_, request, audience):
        assert audience == "test-client"
        return claims

    monkeypatch.setattr(auth, "verify_oauth2_token", verify)
    headers = {"Authorization": "Bearer unit-test"}
    response = client.post("/api/v1/auth/google", headers=headers)
    assert response.json() == {"signed_in": True, "admin": True}
    assert "no-store" in response.headers["cache-control"]
    claims["email_verified"] = False
    assert client.get(root + "/admin/drives", headers=headers).status_code == 401

    def expired(*args, **kwargs):
        raise ValueError("invalid")

    monkeypatch.setattr(auth, "verify_oauth2_token", expired)
    assert client.get(root + "/admin/drives", headers=headers).status_code == 401


def test_lifecycle(api):
    client, root = api

    def login(subject, admin=False):
        client.app.dependency_overrides[auth.identify] = lambda: auth.User(
            subject, admin
        )

    area = client.get(root + "/areas?limit=1").json()["items"][0]
    today = date.today().isoformat()
    payload = {
        "title": "API test",
        "participants": ["Students", "Residents"],
        "planned_on": today,
        "target": 10,
        "area_id": area["id"],
        "request_id": str(uuid4()),
    }
    path = root + "/drives"
    login("owner")
    assert (
        client.post(path, json=dict(payload, participants=["unknown"])).status_code
        == 422
    )
    response = client.post(path, json=payload)
    assert response.status_code == 201, response.text
    key = response.json()["id"]
    url = path + "/" + key
    assert client.post(path, json=payload).status_code == 409
    assert client.get(url).status_code == 404
    assert client.get(url + "/checks.ics").status_code == 404
    assert response.json()["follow_up"] is None
    assert client.get(url + "/temperature").status_code == 404
    assert key not in client.get(path).text
    assert client.get(root + "/me/drives/" + key).status_code == 200
    approve = root + "/admin/drives/" + key + "/approve"
    assert client.post(approve, json={"revision": 1}).status_code == 403
    login("reviewer", True)
    assert key in client.get(root + "/admin/drives").text
    assert client.get(root + "/me/drives/" + key).status_code == 404
    assert (
        client.patch(url, json={"revision": 1, "status": "cancelled"}).status_code
        == 404
    )
    assert client.post(approve, json={"revision": 2}).status_code == 409
    assert client.post(approve, json={"revision": 1}).status_code == 200
    login("owner")
    progress = {"status": "planted", "planted": 10, "planted_on": today}
    assert client.patch(url, json=dict(revision=1, **progress)).status_code == 409
    assert client.patch(url, json=dict(revision=2, **progress)).status_code == 200
    survey = {"revision": 3, "checked_on": today, "inspected": 9, "living": 10}
    assert client.post(url + "/survival", json=survey).status_code == 422
    survey["inspected"] = 10
    assert client.post(url + "/survival", json=survey).status_code == 200
    client.app.dependency_overrides.clear()
    result = client.get(url).json()
    assert result["participants"] == payload["participants"]
    assert result["follow_up"]["interval_days"] == 90
    calendar = client.get(url + "/checks.ics")
    assert (
        calendar.status_code == 200 and "RRULE:FREQ=DAILY;INTERVAL=90" in calendar.text
    )
    assert "TRIGGER:-P1D" in calendar.text
    assert "API test" not in calendar.text
    assert result["surveys"][0]["survival_percent"] == 100
    assert not {"footprint", "owner", "actor", "request_id"}.intersection(result)
    assert (
        key
        in client.get(path, params={"status": "planted", "area_id": area["id"]}).text
    )
    assert client.get(url + "/temperature").json() == {
        "message": "Too early to measure"
    }


def test_seasons_exclude_planting_window_and_mismatch(tmp_path):
    import json

    from .raster import windows

    city = json.loads((ROOT / "config/cities.json").read_bytes())[0]
    config = json.loads(
        (ROOT / "config" / (city["id"] + ".pipeline.json")).read_bytes()
    )
    meta = {
        "periods": ["current", "2021", "2022", "2023"],
        "config": config,
        "cutoff": "2023-06-01",
    }
    for year in meta["periods"][1:]:
        folder = tmp_path / year
        folder.mkdir()
        (folder / "metadata.json").write_text(
            json.dumps(
                {
                    "start": year + "-" + config["season_start"],
                    "end": year + "-" + config["season_end"],
                }
            )
        )
    planted = date.fromisoformat("2022-" + config["season_start"])
    pair = windows(tmp_path, meta, planted)
    assert [w[0] for w in pair] == ["2021", "2023"]
    assert windows(tmp_path, meta, date.fromisoformat(meta["cutoff"])) is None
    (tmp_path / "2023" / "metadata.json").write_text(
        json.dumps({"start": "2023-01-01", "end": "2023-01-31"})
    )
    assert windows(tmp_path, meta, planted) is None


def test_nodata_is_transparent(tmp_path):
    import io
    import json
    import math

    import numpy as np
    import rasterio
    from PIL import Image
    from rasterio.transform import from_origin
    from rasterio.warp import transform

    from .raster import render

    city = json.loads((ROOT / "config/cities.json").read_bytes())[0]
    config = json.loads(
        (ROOT / "config" / (city["id"] + ".pipeline.json")).read_bytes()
    )
    crs = config["grid_crs"]
    point = json.loads((ROOT / "config" / config["wards"]["file"]).read_bytes())[
        "features"
    ][0]
    from shapely.geometry import shape

    center = shape(point["geometry"]).representative_point()
    east, north = transform("EPSG:4326", crs, [center.x], [center.y])
    with rasterio.open(
        tmp_path / "empty.tif",
        "w",
        driver="GTiff",
        width=512,
        height=512,
        crs=crs,
        transform=from_origin(east[0] - 7680, north[0] + 7680, 30, 30),
        count=1,
        dtype="float32",
        nodata=-9999,
    ) as dst:
        dst.set_band_description(1, "temperature")
        dst.write(np.full((512, 512), -9999, dtype="float32"), 1)
        index = [{"file": "empty.tif", "bounds": list(dst.bounds)}]
    (tmp_path / "tiles.json").write_text(json.dumps(index))
    x = int((center.x + 180) / 360 * 4096)
    y = int((1 - math.asinh(math.tan(math.radians(center.y))) / math.pi) * 2048)
    png = render(tmp_path, "temperature", 12, x, y, {"crs": crs})
    assert Image.open(io.BytesIO(png)).getchannel("A").getbbox() is None


def test_versioned_ward_map(api):
    from shapely.geometry import Point, shape

    from .maps import boundaries

    client, root = api
    settings, wards = boundaries(client.app.state.config, root.split("/")[-1])
    assert client.get(root + "/ward-map?version=old").status_code == 409
    response = client.get(
        root + "/ward-map", params={"version": settings["wards"]["sha256"]}
    )
    features = response.json()["features"]
    assert len(features) == len(wards)
    for feature in features:
        key = feature["properties"]["id"]
        assert feature["geometry"] == wards[key]["geometry"]
        lat, lon = feature["properties"]["anchor"]
        assert shape(feature["geometry"]).covers(Point(lon, lat))


@pytest.mark.parametrize(
    ("values", "expected"),
    [
        ([], []),
        ([None], []),
        ([30], [0]),
        ([31] + [30] * 9 + [None], [0]),
        ([32, 31] + [30] * 9, [0, 1]),
        ([32, 31, 31, 30.99999] + [30] * 7, [0, 1, 2]),
        ([30] * 10, list(range(10))),
        (list(range(369)), list(range(368, 331, -1))),
    ],
)
def test_hotspot_cutoff(values, expected):
    from .maps import hottest_wards

    rows = {
        i: {"id": i, "temperature": {"mean": value}} for i, value in enumerate(values)
    }
    rows[None] = {"id": None, "temperature": {"mean": 100}}
    assert [row["id"] for row in hottest_wards(rows)] == expected


def test_private_errors_are_not_cached_or_echoed(api):
    client, root = api
    for path in ("/me/drives", "/admin/drives"):
        response = client.get(root + path)
        assert response.status_code == 401
        assert "no-store" in response.headers["Cache-Control"]
        assert response.headers["X-Content-Type-Options"] == "nosniff"
    client.app.dependency_overrides[auth.identify] = lambda: auth.User("owner", False)
    response = client.post(root + "/drives", json={"footprint": "private input"})
    assert response.status_code == 422
    assert "private input" not in response.text
    assert "no-store" in response.headers["Cache-Control"]


def test_checks_follow_actual_planting_and_keep_partial_due():
    from .drives import follow_up

    drive = {"status": "planned", "planned_on": "2025-01-01", "surveys": []}
    assert follow_up(drive) == {"kind": "Status", "due": "2025-01-01"}
    drive.update(status="planted", planted_on="2025-01-03")
    assert follow_up(drive)["due"] == "2025-04-03"
    drive["surveys"].append({"checked_on": "2025-04-04", "survival_percent": None})
    assert follow_up(drive)["due"] == "2025-04-03"
    drive["surveys"].append({"checked_on": "2025-04-05", "survival_percent": 0})
    assert follow_up(drive)["due"] == "2025-07-02"
    assert follow_up({"status": "cancelled"}) is None


def test_low_ndvi_includes_ties_but_excludes_city_and_missing():
    from .maps import low_vegetation

    rows = {i: {"ndvi": {"mean": i}} for i in range(11)}
    rows.update(
        {None: {"ndvi": {"mean": -5}}, 11: {"ndvi": {"mean": 1}}, 12: {"ndvi": None}}
    )
    assert low_vegetation(rows) == {0, 1, 11}


def test_private_survey_point(api, tmp_path):
    import json

    from shapely.geometry import shape

    from . import maps

    client, root = api
    snapshot = maps.Snapshot(ROOT / "config", tmp_path, root.split("/")[-1])
    ward, other = list(snapshot.wards)[:2]
    p = shape(snapshot.wards[ward]["geometry"]).representative_point()
    snapshot.publication = {"release": "test"}
    snapshot.meta = {"screening": True}
    snapshot.folder = tmp_path
    (tmp_path / "candidates.json").write_text(
        json.dumps({ward: [{"id": "point", "lon": p.x, "lat": p.y}], other: []})
    )
    client.app.dependency_overrides[maps.city_snapshot] = lambda: snapshot
    client.app.dependency_overrides[auth.identify] = lambda: auth.User("owner", False)
    candidate = {"id": "point", "release": "test", "field_verified": True}
    payload = {
        "request_id": str(uuid4()),
        "area_id": ward,
        "target": 1,
        "title": "Test",
        "planned_on": date.today().isoformat(),
        "candidate": candidate,
    }
    path = root + "/drives"
    for changes, status in [
        ({"release": "old"}, 409),
        ({"field_verified": False}, 422),
        ({"id": "unknown"}, 422),
        ({"lon": 0}, 422),
    ]:
        assert (
            client.post(
                path, json=dict(payload, candidate={**candidate, **changes})
            ).status_code
            == status
        )
    assert client.post(path, json=dict(payload, area_id=other)).status_code == 422
    response = client.post(path, json=payload)
    assert response.status_code == 201, response.text
    drive = response.json()
    assert drive["candidate"]["lat"] == p.y
    client.app.dependency_overrides[auth.identify] = lambda: auth.User("admin", True)
    assert (
        client.post(
            root + "/admin/drives/" + drive["id"] + "/approve", json={"revision": 1}
        ).status_code
        == 200
    )
    public = client.get(path + "/" + drive["id"])
    assert public.status_code == 200 and "candidate" not in public.json()


def test_screening_manifest(tmp_path):
    import hashlib
    import json

    from shapely.geometry import shape

    from . import candidates, maps

    city = maps.read(ROOT / "config/cities.json")
    # Use an existing boundary to check coordinate order and release integrity.
    key = city[0]["id"]
    _, wards = maps.boundaries(ROOT / "config", key)
    ward = next(iter(wards))
    polygon = shape(wards[ward]["geometry"])
    centre = polygon.representative_point()
    point = {
        "id": "test",
        "temperature": 20,
        "ndvi": 0.4,
        "temperature_date": "2025-01-01",
        "ndvi_date": "2025-03-31",
        "lat": centre.y,
        "lon": centre.x,
    }
    info = {"sources": candidates.SOURCES, "start": "2025-01-01", "end": "2025-03-31"}
    path = tmp_path / "candidates.json"

    def check():
        path.write_text(json.dumps({ward: [point]}))
        info["sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
        candidates.validate(
            tmp_path, {"screening": info, "cutoff": info["end"]}, {ward: wards[ward]}
        )

    check()
    point["lat"] = polygon.bounds[3] + 1
    with pytest.raises(ValueError):
        check()
    point["lat"] = centre.y
    point["temperature_date"] = "2024-12-31"
    with pytest.raises(ValueError):
        check()


def test_community_review_volunteers_and_photos(api):
    from io import BytesIO

    from PIL import Image

    client, root = api

    def login(subject, admin=False):
        client.app.dependency_overrides[auth.identify] = lambda: auth.User(
            subject, admin
        )

    ward = client.get(root + "/areas?limit=1").json()["items"][0]["id"]
    guide = client.get(root + "/field-guide/" + ward).json()
    url = root + "/suggestions"
    point = {
        "area_id": ward,
        "lat": guide["lat"],
        "lon": guide["lon"],
        "kind": "Park",
        "ownership": "Unknown",
        "water": "Yes",
        "notes": "private notes",
        "consent": True,
    }
    assert client.post(url, json=point).status_code == 401
    login("owner")
    assert client.post(url, json=dict(point, lat=91)).status_code == 422
    suggestion = client.post(url, json=point).json()["id"]
    review = root + "/admin/suggestions/" + suggestion
    assert client.post(url, json=point).status_code == 409
    assert client.get(url).json() == []
    assert client.post(review, json={"status": "inspected"}).status_code == 403
    login("review", True)
    assert client.post(review, json={"status": "approved"}).status_code == 409
    for status in ["inspected", "approved"]:
        assert client.post(review, json={"status": status}).status_code == 200
    assert "notes" not in client.get(url).json()[0]
    login("owner")
    day = date.today().isoformat()
    path = root + "/drives"
    body = {
        "title": "Test",
        "area_id": ward,
        "planned_on": "2099-01-01",
        "request_id": str(uuid4()),
        "suggestion": suggestion,
        "capacity": 1,
        "target": 4,
    }
    assert client.post(path, json=body).status_code == 422
    body["permission"] = True
    key = client.post(path, json=body).json()["id"]
    assert client.get(url).json() == []
    assert (
        client.post(path, json=dict(body, request_id=str(uuid4()))).status_code == 422
    )
    drive = path + "/" + key
    photos = root + "/evidence/" + key + "/photos"
    image = BytesIO()
    Image.new("RGB", (20, 20)).save(image, format="JPEG")
    headers = {
        "X-Lat": str(point["lat"]),
        "X-Lon": str(point["lon"]),
        "X-Accuracy": "5",
    }
    assert (
        client.post(
            photos + "?stage=Before", content=b"bad", headers=headers
        ).status_code
        == 422
    )
    assert (
        client.post(
            photos + "?stage=Before", content=image.getvalue(), headers=headers
        ).status_code
        == 200
    )
    photo = client.get(photos).json()[0]["id"]
    login("volunteer")
    assert client.get(photos + "/" + photo).status_code == 404
    assert client.post(drive + "/join", json={"name": "Test"}).status_code == 404
    login("review", True)
    assert client.get(photos + "/" + photo).headers["content-type"] == "image/jpeg"
    assert (
        client.post(
            root + "/admin/evidence/" + key + "/photos/" + photo + "?decision=accepted"
        ).status_code
        == 200
    )
    assert (
        client.post(
            root + "/admin/drives/" + key + "/approve", json={"revision": 1}
        ).status_code
        == 200
    )
    login("volunteer")
    assert "suggestion" not in client.get(drive).json()
    assert client.post(drive + "/join", json={"name": "Alias"}).status_code == 200
    assert client.post(drive + "/leave").status_code == 200
    assert client.post(drive + "/join", json={"name": "Alias"}).status_code == 200
    mid = client.get(root + "/me/volunteers").json()[0]["id"]
    login("other")
    assert client.get(root + "/me/volunteers").json() == []
    assert client.post(drive + "/join", json={"name": "Alias"}).status_code == 409
    assert client.get(root + "/volunteers").json()[key] == 1
    confirm = drive + "/attendance/" + mid
    assert client.post(confirm, json={"minutes": 60}).status_code == 404
    login("owner")
    assert client.post(confirm, json={"minutes": 60}).status_code == 409
    assert (
        client.patch(
            drive,
            json={"revision": 2, "status": "planted", "planted": 4, "planted_on": day},
        ).status_code
        == 200
    )
    assert client.post(confirm, json={"minutes": 60}).status_code == 200
    survey = {
        "revision": 3,
        "checked_on": day,
        "living": 3,
        "inspected": 4,
        "height_m": 1,
        "health": "Mixed",
        "replacements": 1,
        "canopy_m": 0.4,
    }
    result = client.post(drive + "/survival", json=survey).json()["surveys"][0]
    assert result["survival_percent"] == 75 and result["height_m"] == 1
    login("volunteer")
    assert client.get(root + "/me/volunteers").json()[0]["minutes"] == 60
    assert client.post(drive + "/leave").status_code == 409
