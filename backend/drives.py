from datetime import UTC, date, datetime, timedelta
from typing import Literal
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, model_validator
from shapely.geometry import Point, Polygon, shape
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

from . import candidates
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


Group = Literal["Students", "Residents", "Organisations", "Campuses"]
CHECK_DAYS = 90


class SurveyPoint(Strict):
    release: str
    id: str
    field_verified: Literal[True]


class Registration(Strict):
    capacity: int | None = Field(None, gt=0, le=10000)
    meeting: str = Field("", max_length=150)
    suggestion: str | None = None
    permission: Literal[True] | None = None
    candidate: SurveyPoint | None = None
    participants: list[Group] = Field(default_factory=list, max_length=4)
    request_id: UUID
    title: str = Field(min_length=1, max_length=120)
    area_id: str
    planned_on: date
    target: int = Field(gt=0, le=10000000)
    footprint: Footprint | None = None


class Revision(Strict):
    revision: int = Field(ge=1)


class Progress(Revision):
    participants: list[Group] | None = Field(default=None, max_length=4)
    status: Literal["planned", "in_progress", "planted", "cancelled"]
    planted_on: date | None = None
    planted: int | None = Field(default=None, gt=0, le=10000000)


class Survey(Revision):
    height_m: float | None = Field(None, gt=0, le=120)
    canopy_m: float | None = Field(None, gt=0, le=150)
    replacements: int | None = Field(None, ge=0, le=10000000)
    care: str | None = Field(None, max_length=200)
    health: Literal["Healthy", "Mixed", "Struggling"] | None = None
    checked_on: date
    inspected: int = Field(gt=0)
    living: int = Field(ge=0)


router = APIRouter(prefix="/api/v1/cities/{city_id}")


def now():
    return datetime.now(UTC).isoformat()


def follow_up(details):
    if details["status"] == "cancelled":
        return None
    if details["status"] != "planted":
        return {"kind": "Status", "due": details["planned_on"]}
    planted = date.fromisoformat(details["planted_on"])
    last = next(
        (
            date.fromisoformat(r["checked_on"])
            for r in reversed(details["surveys"])
            if r["survival_percent"] is not None
        ),
        planted,
    )
    # Each full check covers the latest elapsed milestone, never future ones.
    days = ((last - planted).days // CHECK_DAYS + 1) * CHECK_DAYS
    return {
        "kind": "Survival",
        "due": (planted + timedelta(days=days)).isoformat(),
        "interval_days": CHECK_DAYS,
    }


def present(row, private=False):
    result = {
        **row.details,
        "id": row.id,
        "revision": row.revision,
        "approved": row.approved,
    }
    result.setdefault("participants", [])
    result["follow_up"] = follow_up(row.details) if row.approved else None
    if not private:
        result.pop("footprint", None)
        result.pop("candidate", None)
        result.pop("suggestion", None)
        result.pop("permission", None)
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
    place = None
    if body.suggestion:
        from .community import places

        place = db.execute(
            select(places).where(
                places.c.id == body.suggestion,
                places.c.city == s.city,
                places.c.status == "approved",
            )
        ).first()
        if (
            not place
            or not body.permission
            or body.candidate
            or place.details["area_id"] != body.area_id
            or (
                body.footprint
                and not shape(body.footprint.model_dump()).covers(
                    Point(place.details["lon"], place.details["lat"])
                )
            )
        ):
            raise HTTPException(422, "Check the location, permission and site boundary")
        if not db.execute(
            update(places)
            .where(places.c.id == body.suggestion, places.c.status == "approved")
            .values(status="reserved")
        ).rowcount:
            raise HTTPException(409, "Location already reserved")
    point = None
    if body.candidate:
        if body.candidate.release != s.publication.get("release") or not s.meta.get(
            "screening"
        ):
            raise HTTPException(409, "Map updated. Select the spot again.")
        point = next(
            (
                p
                for p in candidates.load(s.folder)[body.area_id]
                if p["id"] == body.candidate.id
            ),
            None,
        )
        if not point or (
            body.footprint
            and not shape(body.footprint.model_dump()).covers(
                Point(point["lon"], point["lat"])
            )
        ):
            raise HTTPException(
                422, "Choose a spot inside the selected ward and site boundary."
            )
    key = uuid4().hex
    details = {
        **body.model_dump(mode="json", exclude={"request_id"}),
        "candidate": {
            **body.candidate.model_dump(),
            "lat": point["lat"],
            "lon": point["lon"],
        }
        if point
        else (
            {
                "id": place.id,
                "lat": place.details["lat"],
                "lon": place.details["lon"],
                "community": True,
            }
            if place
            else None
        ),
        "participants": list(dict.fromkeys(body.participants)),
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
    details = {
        **row.details,
        **body.model_dump(mode="json", exclude={"revision", "participants"}),
    }
    if body.participants is not None:
        details["participants"] = list(dict.fromkeys(body.participants))
    if details.get("suggestion") and body.status in ("cancelled", "planted"):
        from .community import places

        db.execute(
            update(places)
            .where(places.c.id == details["suggestion"])
            .values(status="completed" if body.status == "planted" else "approved")
        )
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
    report = body.model_dump(mode="json", exclude={"revision"}, exclude_none=True)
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


@router.get("/drives/{key}/checks.ics")
def calendar(s: S, key: str, db=DB):
    row = lookup(db, s, key)
    check = follow_up(row.details)
    if not check or check["kind"] != "Survival":
        raise HTTPException(404, "No survival schedule yet")
    # Only server-generated values are interpolated in iCalendar properties.
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//CoolCanopy//Survival//EN",
        "BEGIN:VEVENT",
        f"UID:{row.id}@coolcanopy",
        "DTSTAMP:" + datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ"),
        "DTSTART;VALUE=DATE:" + check["due"].replace("-", ""),
        f"RRULE:FREQ=DAILY;INTERVAL={CHECK_DAYS}",
        f"SUMMARY:Tree survival check - {row.id[:8]}",
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        "DESCRIPTION:Check the original trees and record survival",
        "TRIGGER:-P1D",
        "END:VALARM",
        "END:VEVENT",
        "END:VCALENDAR",
        "",
    ]
    return Response(
        "\r\n".join(lines),
        media_type="text/calendar",
        headers={"Content-Disposition": "attachment; filename=checks.ics"},
    )
