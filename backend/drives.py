from datetime import UTC, date, datetime
from typing import Literal
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, model_validator
from shapely.geometry import Polygon, shape
from sqlalchemy import (
    JSON,
    Boolean,
    Column,
    Integer,
    MetaData,
    String,
    Table,
    UniqueConstraint,
    create_engine,
    insert,
    select,
    update,
)
from sqlalchemy.engine import make_url
from sqlalchemy.exc import IntegrityError

from .auth import Admin, Current
from .maps import LIMIT, OFFSET, S
from .raster import change

schema = MetaData()
drives = Table(
    "drives",
    schema,
    Column("id", String, primary_key=True),
    Column("city", String, nullable=False, index=True),
    Column("owner", String, nullable=False),
    Column("request_id", String, nullable=False),
    Column("approved", Boolean, nullable=False),
    Column("revision", Integer, nullable=False),
    Column("details", JSON, nullable=False),
    UniqueConstraint("city", "owner", "request_id"),
)
history = Table(
    "drive_events",
    schema,
    Column("drive", String, primary_key=True),
    Column("revision", Integer, primary_key=True),
    Column("actor", String, nullable=False),
    Column("event", String, nullable=False),
    Column("at", String, nullable=False),
    Column("details", JSON, nullable=False),
)


def database(url):
    parsed = make_url(url)
    if parsed.get_backend_name() in {"postgres", "postgresql"}:
        parsed = parsed.set(drivername="postgresql+psycopg")
    return create_engine(parsed, pool_pre_ping=True, hide_parameters=True)


def transaction(request: Request):
    with request.app.state.engine.begin() as conn:
        yield conn


DB = Depends(transaction, scope="function")


class Strict(BaseModel):
    model_config = ConfigDict(
        extra="forbid", str_strip_whitespace=True, allow_inf_nan=False
    )


class Footprint(Strict):
    type: Literal["Polygon"]
    coordinates: list[list[tuple[float, float]]] = Field(min_length=1, max_length=1)

    @model_validator(mode="after")
    def valid(self):
        ring = self.coordinates[0]
        if (
            not 4 <= len(ring) <= 500
            or ring[0] != ring[-1]
            or not Polygon(ring).is_valid
        ):
            raise ValueError("Use a closed valid polygon with 4–500 positions")
        return self


class Registration(Strict):
    request_id: UUID
    title: str = Field(min_length=1, max_length=120)
    area_id: str
    planned_on: date
    target: int = Field(gt=0, le=10000000)
    footprint: Footprint | None = None


class Revision(Strict):
    revision: int = Field(ge=1)


class Progress(Revision):
    status: Literal["planned", "in_progress", "planted", "cancelled"]
    planted_on: date | None = None
    planted: int | None = Field(default=None, gt=0, le=10000000)


class Survey(Revision):
    checked_on: date
    inspected: int = Field(gt=0)
    living: int = Field(ge=0)


router = APIRouter(prefix="/api/v1/cities/{city_id}")


def now():
    return datetime.now(UTC).isoformat()


def present(row, private=False):
    result = {
        **row.details,
        "id": row.id,
        "revision": row.revision,
        "approved": row.approved,
    }
    if not private:
        result.pop("footprint", None)
    return result


def lookup(db, s, key, *, owner=None, pending=False):
    query = select(drives).where(drives.c.city == s.city, drives.c.id == key)
    if owner is not None:
        query = query.where(drives.c.owner == owner)
    else:
        query = query.where(drives.c.approved.is_(not pending))
    row = db.execute(query).first()
    if not row:
        raise HTTPException(404, "Unknown drive")
    return row


def record(db, key, revision, user, event, details):
    db.execute(
        insert(history).values(
            drive=key,
            revision=revision,
            actor=user.subject,
            event=event,
            at=now(),
            details=details,
        )
    )


def revise(db, row, body, user, event, details):
    next_revision = body.revision + 1
    if row.revision != body.revision:
        raise HTTPException(409, "Refresh the drive and try again")
    changed = db.execute(
        update(drives)
        .where(drives.c.id == row.id, drives.c.revision == body.revision)
        .values(
            details=details,
            revision=next_revision,
            approved=row.approved or event == "approved",
        )
        .returning(drives)
    ).first()
    if not changed:
        raise HTTPException(409, "Drive changed during update")
    record(db, row.id, next_revision, user, event, details)
    return present(changed, private=event != "approved")


@router.post("/drives", status_code=201)
def register(s: S, user: Current, body: Registration, db=DB):
    if body.area_id not in s.wards:
        raise HTTPException(422, "Select a ward in this city")
    if body.footprint and not shape(s.wards[body.area_id]["geometry"]).covers(
        shape(body.footprint.model_dump())
    ):
        raise HTTPException(422, "The site must be inside the selected ward")
    key = uuid4().hex
    details = {
        **body.model_dump(mode="json", exclude={"request_id"}),
        "status": "planned",
        "surveys": [],
        "created_at": now(),
    }
    try:
        row = db.execute(
            insert(drives)
            .values(
                id=key,
                city=s.city,
                owner=user.subject,
                request_id=str(body.request_id),
                approved=False,
                revision=1,
                details=details,
            )
            .returning(drives)
        ).one()
    except IntegrityError:
        raise HTTPException(409, "Registration already submitted") from None
    record(db, key, 1, user, "registered", details)
    return present(row, True)


@router.get("/drives")
def public(
    s: S,
    limit: LIMIT = 50,
    offset: OFFSET = 0,
    area_id: str | None = None,
    status: str | None = None,
    planned_from: date | None = None,
    planned_to: date | None = None,
    db=DB,
):
    q = select(drives).where(drives.c.city == s.city, drives.c.approved.is_(True))
    for name, value in [("area_id", area_id), ("status", status)]:
        if value:
            q = q.where(drives.c.details[name].as_string() == value)
    if planned_from:
        q = q.where(
            drives.c.details["planned_on"].as_string() >= planned_from.isoformat()
        )
    if planned_to:
        q = q.where(
            drives.c.details["planned_on"].as_string() <= planned_to.isoformat()
        )
    return [
        present(row)
        for row in db.execute(q.order_by(drives.c.id).offset(offset).limit(limit))
    ]


@router.get("/drives/{key}")
def detail(s: S, key: str, db=DB):
    result = present(lookup(db, s, key))
    events = (
        select(history.c.event, history.c.at, history.c.revision)
        .where(history.c.drive == key)
        .order_by(history.c.revision)
    )
    result["history"] = [dict(row) for row in db.execute(events).mappings()]
    return result


@router.get("/me/drives")
def mine(s: S, user: Current, limit: LIMIT = 50, offset: OFFSET = 0, db=DB):
    q = select(drives).where(drives.c.city == s.city, drives.c.owner == user.subject)
    return [
        present(row, True)
        for row in db.execute(q.order_by(drives.c.id).offset(offset).limit(limit))
    ]


@router.get("/me/drives/{key}")
def own(s: S, user: Current, key: str, db=DB):
    return present(lookup(db, s, key, owner=user.subject), True)


@router.get("/admin/drives")
def queue(s: S, user: Admin, limit: LIMIT = 50, offset: OFFSET = 0, db=DB):
    q = select(drives).where(drives.c.city == s.city, drives.c.approved.is_(False))
    return [
        present(row, True)
        for row in db.execute(q.order_by(drives.c.id).offset(offset).limit(limit))
    ]


@router.post("/admin/drives/{key}/approve")
def approve(s: S, user: Admin, key: str, body: Revision, db=DB):
    row = lookup(db, s, key, pending=True)
    return revise(db, row, body, user, "approved", row.details)


@router.patch("/drives/{key}")
def progress(s: S, user: Current, key: str, body: Progress, db=DB):
    row = lookup(db, s, key, owner=user.subject)
    transitions = {
        "planned": {"in_progress", "planted", "cancelled"},
        "in_progress": {"planted", "cancelled"},
    }
    if body.status not in transitions.get(row.details["status"], set()):
        raise HTTPException(422, "Invalid status change")
    if body.status == "planted":
        if (
            not body.planted
            or not body.planted_on
            or body.planted_on > datetime.now(ZoneInfo(s.meta_timezone)).date()
        ):
            raise HTTPException(
                422, "Enter the actual count and planting date through today"
            )
    elif body.planted or body.planted_on:
        raise HTTPException(
            422, "Only planted drives have an actual planting date and count"
        )
    details = {**row.details, **body.model_dump(mode="json", exclude={"revision"})}
    return revise(db, row, body, user, "progress", details)


@router.post("/drives/{key}/survival")
def survival(s: S, user: Current, key: str, body: Survey, db=DB):
    row = lookup(db, s, key, owner=user.subject)
    data = row.details
    surveys = data["surveys"]
    if (
        data["status"] != "planted"
        or not body.living <= body.inspected <= data["planted"]
        or not data["planted_on"]
        <= body.checked_on.isoformat()
        <= datetime.now(ZoneInfo(s.meta_timezone)).date().isoformat()
        or (surveys and body.checked_on.isoformat() <= surveys[-1]["checked_on"])
    ):
        raise HTTPException(
            422, "Check the survey date, original tree count and number inspected"
        )
    report = body.model_dump(mode="json", exclude={"revision"})
    report["survival_percent"] = (
        100 * body.living / data["planted"]
        if body.inspected == data["planted"]
        else None
    )
    return revise(
        db, row, body, user, "survey", {**data, "surveys": [*surveys, report]}
    )


@router.get("/drives/{key}/temperature")
def temperature(s: S, key: str, db=DB):
    return change(s, lookup(db, s, key).details)
