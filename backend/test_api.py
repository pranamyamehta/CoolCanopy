import json

import pytest
from fastapi.testclient import TestClient

from .main import app, create_app

client = TestClient(app)


def test_unpublished_city():
    cities = client.get("/api/v1/cities").json()
    for city in cities:
        response = client.get(f"/api/v1/cities/{city['id']}/layers")
        assert response.status_code == 200
        assert response.json() == {"layers": [], "last_updated": None}


def test_unknown_city():
    assert client.get("/api/v1/cities/!invalid/layers").status_code == 404


def test_duplicate_city_rejected(tmp_path):
    city = client.get("/api/v1/cities").json()[0]
    path = tmp_path / "cities.json"
    path.write_text(json.dumps([city, city]))
    with pytest.raises(ValueError, match="unique"):
        create_app(path)
