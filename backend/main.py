import json
import os
import re
from datetime import UTC, datetime, timedelta
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter

ROOT = Path(__file__).resolve().parents[1]
load_dotenv(ROOT / ".env")


class City(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    id: str = Field(pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$")
    name: str = Field(min_length=1)
    timezone: str = Field(min_length=1)


class Layers(BaseModel):
    release: str | None = None
    stale: bool = False
    periods: list[str] = Field(default_factory=list)
    cutoff: str | None = None
    last_updated: str | None = None
    layers: list[str] = Field(default_factory=list)


def create_app(path: Path, data: Path = ROOT / "data") -> FastAPI:
    cities = TypeAdapter(list[City]).validate_json(path.read_bytes())
    ids = {city.id for city in cities}
    if not cities or len(ids) != len(cities):
        raise ValueError("Configure at least one city and use unique IDs")

    api = FastAPI(title="CoolCanopy")

    @api.get("/api/v1/cities")
    def list_cities() -> list[City]:
        return cities

    @api.get("/api/v1/cities/{city_id}/layers", response_model_exclude_unset=True)
    def layers(city_id: str) -> Layers:
        if city_id not in ids:
            raise HTTPException(404, "Unknown city")
        pointer = data / "latest.json"
        if not pointer.is_file():
            return Layers(last_updated=None, layers=[])
        manifest = json.loads(pointer.read_bytes())
        metadata = data / "releases" / manifest["release"] / city_id / "metadata.json"
        if not metadata.exists():
            return Layers(last_updated=None, layers=[])
        details = json.loads(metadata.read_bytes())
        updated = datetime.fromisoformat(manifest["last_updated"])
        return Layers(
            **manifest,
            layers=["temperature", "ndvi"],
            periods=details["periods"],
            cutoff=details["cutoff"],
            stale=(data / "failure.json").exists()
            or datetime.now(UTC) - updated > timedelta(days=8),
        )

    @api.get("/api/v1/cities/{city_id}/releases/{release}/{asset:path}")
    def download(city_id: str, release: str, asset: str):
        pointer = data / "latest.json"
        allowed = r"(?:metadata|rankings|sites)\.json|(?:current|[0-9]{4})/(?:(?:areas|tiles|metadata)\.json|-?[0-9]+_-?[0-9]+\.tif)"
        if (
            city_id not in ids
            or not re.fullmatch(allowed, asset)
            or not pointer.exists()
            or release != json.loads(pointer.read_bytes())["release"]
        ):
            raise HTTPException(404, "Unknown release or asset")
        file = data / "releases" / release / city_id / asset
        if not file.is_file():
            raise HTTPException(404, "Unknown asset")
        return FileResponse(file)

    return api


app = create_app(ROOT / os.getenv("CITY_CONFIG", "config/cities.json"))
