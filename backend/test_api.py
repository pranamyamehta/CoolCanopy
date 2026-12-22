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


def test_one_service(tmp_path):
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("UI")
    (dist / "asset.js").write_text("asset")
    (tmp_path / ".env").write_text("private")
    with TestClient(
        create_app(ROOT / "config/cities.json", tmp_path, "sqlite://", frontend=dist)
    ) as client:
        assert client.get("/?view=insights").text == "UI"
        assert client.get("/asset.js").text == "asset"
        assert client.get("/api/v1/cities").json()
        assert client.get("/healthz").json() == {"status": "ok", "map_loaded": False}
        for path in ("/.env", "/%2e%2e/.env", "/api/v1/missing", "/backend/main.py"):
            assert client.get(path).status_code == 404


def test_production_requires_postgres(monkeypatch):
    from .main import production_frontend

    monkeypatch.setenv("COOLCANOPY_PRODUCTION", "1")
    for url in ("", "sqlite:///local.db"):
        monkeypatch.setenv("DATABASE_URL", url)
        with pytest.raises(RuntimeError, match="PostgreSQL"):
            production_frontend()
    monkeypatch.setenv("DATABASE_URL", "postgresql://db/canopy")
    assert production_frontend() == ROOT / "frontend/dist"
