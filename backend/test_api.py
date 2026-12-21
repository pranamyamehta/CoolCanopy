import json

import pytest
from fastapi.testclient import TestClient

from .main import ROOT, create_app


@pytest.fixture
def client(tmp_path):
    return TestClient(create_app(ROOT / "config/cities.json", tmp_path))


def test_unpublished_city(client):
    cities = client.get("/api/v1/cities").json()
    for city in cities:
        response = client.get(f"/api/v1/cities/{city['id']}/layers")
        assert response.status_code == 200
        assert response.json() == {"layers": [], "last_updated": None}


def test_unknown_city(client):
    assert client.get("/api/v1/cities/!invalid/layers").status_code == 404


def test_duplicate_city_rejected(tmp_path, client):
    city = client.get("/api/v1/cities").json()[0]
    path = tmp_path / "cities.json"
    path.write_text(json.dumps([city, city]))
    with pytest.raises(ValueError, match="unique"):
        create_app(path)


def test_incomplete_releases_private(client, tmp_path):
    city = client.get("/api/v1/cities").json()[0]["id"]
    base = f"/api/v1/cities/{city}/releases/"
    folder = tmp_path / "releases" / "partial" / city
    folder.mkdir(parents=True)
    (folder / "metadata.json").touch()
    assert client.get(base + "partial/metadata.json").status_code == 404
    assert client.get(base + "partial/.env").status_code == 404
