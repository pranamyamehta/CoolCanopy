import asyncio
import os
from contextlib import asynccontextmanager, suppress
from pathlib import Path
from time import monotonic

from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter

from . import auth, community, drives, maps, releases

ROOT = Path(__file__).resolve().parents[1]
load_dotenv(ROOT / ".env")


class City(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    id: str = Field(pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$")
    name: str = Field(min_length=1)
    timezone: str = Field(min_length=1)


def create_app(
    path: Path,
    data: Path = ROOT / "data",
    database_url: str | None = None,
    *,
    source: str | None = None,
    frontend: Path | None = None,
):
    cities = TypeAdapter(list[City]).validate_json(path.read_bytes())
    if not cities or len({city.id for city in cities}) != len(cities):
        raise ValueError("Configure at least one city and use unique IDs")
    engine = drives.database(
        database_url
        or os.getenv("DATABASE_URL")
        or f"sqlite:///{ROOT / 'coolcanopy.sqlite3'}"
    )

    async def update():
        return await asyncio.to_thread(
            releases.refresh, data, path.parent, api.state.cities, source
        )

    async def poll(success):
        if success is None:
            success = await update()
        while True:
            await asyncio.sleep(900 if success else 60)
            success = await update()

    @asynccontextmanager
    async def lifespan(app):
        drives.schema.create_all(engine)
        with engine.begin() as db:
            db.exec_driver_sql(
                "INSERT INTO photo_budget (slot,used) VALUES (1,0) ON CONFLICT(slot) DO NOTHING"
            )
        task = None
        if source:
            # Warm caches serve immediately, even if GitHub is offline.
            ready = (data / "latest.json").is_file()
            task = asyncio.create_task(poll(None if ready else await update()))
        try:
            yield
        finally:
            if task:
                task.cancel()
                with suppress(asyncio.CancelledError):
                    await task
            engine.dispose()

    api = FastAPI(title="CoolCanopy", lifespan=lifespan)
    api.state.engine = engine
    api.state.cities = {city.id: city for city in cities}
    api.state.data = data
    api.state.config = path.parent

    # A per-process cap for costly routes. Multi-worker deployments also need an edge limit.
    buckets = {}
    minute = int(monotonic() // 60)

    @api.exception_handler(RequestValidationError)
    async def invalid_request(request: Request, error: RequestValidationError):
        # Do not echo submitted private geometry or other rejected input.
        fields = sorted(
            {
                str(e["loc"][1])
                for e in error.errors()
                if len(e["loc"]) > 1 and e["type"] != "extra_forbidden"
            }
        )
        message = (
            "Check " + ", ".join(fields) if fields else "Check the submitted fields"
        )
        return JSONResponse({"detail": message}, status_code=422)

    @api.middleware("http")
    async def privacy(request: Request, call_next):
        nonlocal minute
        if request.method in {"POST", "PATCH"} or request.url.path.endswith("/exports"):
            now = int(monotonic() // 60)
            if minute != now:
                buckets.clear()
                minute = now
            key = request.client.host if request.client else "local"
            if buckets.get(key, 0) >= 60:
                return JSONResponse(
                    {"detail": "Please retry in a minute"},
                    status_code=429,
                    headers={"Retry-After": "60", "Cache-Control": "private, no-store"},
                )
            buckets[key] = buckets.get(key, 0) + 1
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "same-origin"
        if (
            "authorization" in request.headers
            or request.method != "GET"
            or "/me/" in request.url.path
            or "/admin/" in request.url.path
            or request.url.path.endswith("/observation")
        ):
            response.headers["Cache-Control"] = "private, no-store"
        return response

    @api.get("/api/v1/cities")
    def list_cities() -> list[City]:
        return cities

    for router in (maps.router, auth.router, drives.router, community.router):
        api.include_router(router)

    @api.get("/healthz", include_in_schema=False)
    def health():
        return {"status": "ok", "map_loaded": (data / "latest.json").is_file()}

    # UI routes use query parameters. Only serve files inside Vite's output.
    if frontend is not None:
        if not (frontend / "index.html").is_file():
            raise RuntimeError("Build the frontend before starting the service.")
        api.mount("/", StaticFiles(directory=frontend, html=True), name="web")
    return api


def production_frontend():
    if os.getenv("COOLCANOPY_PRODUCTION") != "1":
        return None
    if not os.getenv("DATABASE_URL", "").startswith(
        ("postgresql://", "postgres://", "postgresql+psycopg://")
    ):
        raise RuntimeError(
            "Set DATABASE_URL to a persistent PostgreSQL connection URL."
        )
    return ROOT / "frontend" / "dist"


app = create_app(
    ROOT / os.getenv("CITY_CONFIG", "config/cities.json"),
    Path(os.getenv("MAP_DATA_DIR") or ROOT / "data").resolve(),
    frontend=production_frontend(),
    source=os.getenv("MAP_REPOSITORY")
    or maps.read(ROOT / "config/map-source.json")["repository"],
)
