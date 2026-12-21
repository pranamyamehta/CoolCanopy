import os
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter

ROOT = Path(__file__).resolve().parents[1]
load_dotenv(ROOT / ".env")


class City(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    id: str = Field(pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$")
    name: str = Field(min_length=1)
    timezone: str = Field(min_length=1)


class Layers(BaseModel):
    last_updated: str | None = None
    layers: list[str] = Field(default_factory=list)


def create_app(path: Path) -> FastAPI:
    cities = TypeAdapter(list[City]).validate_json(path.read_bytes())
    ids = {city.id for city in cities}
    if not cities or len(ids) != len(cities):
        raise ValueError("Configure at least one city and use unique IDs")

    api = FastAPI(title="CoolCanopy")

    @api.get("/api/v1/cities")
    def list_cities() -> list[City]:
        return cities

    @api.get("/api/v1/cities/{city_id}/layers")
    def layers(city_id: str) -> Layers:
        if city_id not in ids:
            raise HTTPException(404, "Unknown city")
        # No verified release has been imported yet.
        return Layers()

    return api


app = create_app(ROOT / os.getenv("CITY_CONFIG", "config/cities.json"))
