"""Community contributions. Exact drive evidence stays owner/admin only."""

import io
from datetime import datetime
from typing import Literal
from uuid import uuid4
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Header, HTTPException, Request, Response
from PIL import Image, ImageOps
from pydantic import Field
from shapely.geometry import Point, shape
from sqlalchemy import (
    JSON,
    Column,
    Integer,
    LargeBinary,
    String,
    Table,
    UniqueConstraint,
    delete,
    func,
    insert,
    select,
    update,
)
from sqlalchemy.exc import IntegrityError

from .auth import Admin, Current
from .drives import DB, Strict, drives, lookup, now, schema
from .maps import S

router = APIRouter(prefix="/api/v1/cities/{city_id}")
places = Table(
    "suggestions",
    schema,
    Column("id", String, primary_key=True),
    Column("city", String, nullable=False),
    Column("owner", String, nullable=False),
    Column("status", String, nullable=False),
    Column("location", String, nullable=False),
    Column("details", JSON, nullable=False),
    Column("reviewer", String),
    UniqueConstraint("city", "location"),
)
members = Table(
    "volunteers",
    schema,
    Column("id", String, primary_key=True),
    Column("drive", String, nullable=False),
    Column("subject", String, nullable=False),
    Column("name", String, nullable=False),
    Column("minutes", Integer),
    UniqueConstraint("drive", "subject"),
)
photos = Table(
    "evidence",
    schema,
    Column("id", String, primary_key=True),
    Column("drive", String, nullable=False, index=True),
    Column("details", JSON, nullable=False),
    Column("jpeg", LargeBinary, nullable=False),
    Column("reviewer", String),
    Column("decision", String),
)
budget = Table(
    "photo_budget",
    schema,
    Column("slot", Integer, primary_key=True),
    Column("used", Integer, nullable=False),
)


class Location(Strict):
    area_id: str
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    kind: Literal["Park", "Roadside", "Campus", "Other"]
    ownership: Literal["Public", "Private", "Unknown"]
    water: Literal["Yes", "No", "Unknown"]
    area_m2: float | None = Field(None, gt=0, le=10000000)
    notes: str = Field(max_length=300)
    consent: Literal[True]


@router.post("/suggestions", status_code=201)
def suggest(s: S, user: Current, body: Location, db=DB):
    if body.area_id not in s.wards or not shape(
        s.wards[body.area_id]["geometry"]
    ).contains(Point(body.lon, body.lat)):
        raise HTTPException(422, "Pick a point inside this ward")
    key = uuid4().hex
    try:
        db.execute(
            insert(places).values(
                id=key,
                city=s.city,
                owner=user.subject,
                status="pending",
                location=f"{body.lat:.5f},{body.lon:.5f}",
                details={**body.model_dump(), "submitted": now()},
            )
        )
    except IntegrityError:
        raise HTTPException(409, "This point has already been submitted") from None
    return {"id": key}


def suggestions(db, s, where, private):
    rows = db.execute(select(places).where(places.c.city == s.city, where))
    return [
        {
            "id": r.id,
            "status": r.status,
            **{
                k: v
                for k, v in r.details.items()
                if private or k in ("area_id", "lat", "lon", "kind", "reviewed")
            },
        }
        for r in rows
    ]


@router.get("/suggestions")
def published(s: S, response: Response, area_id: str | None = None, db=DB):
    response.headers["Cache-Control"] = "no-store"
    where = places.c.status == "approved"
    if area_id is not None:
        where &= places.c.details["area_id"].as_string() == area_id
    return suggestions(db, s, where, False)


@router.get("/me/suggestions")
def own(s: S, user: Current, db=DB):
    return suggestions(db, s, places.c.owner == user.subject, True)


@router.get("/admin/suggestions")
def review_list(s: S, user: Admin, db=DB):
    return suggestions(
        db, s, places.c.status.in_(["pending", "inspected", "approved"]), True
    )


class Decision(Strict):
    status: Literal["approved", "rejected"]
    verified: Literal[True] | None = None


@router.post("/admin/suggestions/{key}")
def review(s: S, user: Admin, key: str, body: Decision, db=DB):
    row = db.execute(
        select(places).where(places.c.city == s.city, places.c.id == key)
    ).first()
    if not row:
        raise HTTPException(404, "Unknown location")
    if body.status == "approved" and not body.verified:
        raise HTTPException(
            422, "Confirm the site inspection, safety and permission first"
        )
    if body.status not in {
        "pending": ["approved", "rejected"],
        "inspected": ["approved", "rejected"],
        "approved": ["rejected"],
    }.get(row.status, []):
        raise HTTPException(409, "Check the inspection status")
    if not db.execute(
        update(places)
        .where(places.c.id == key, places.c.status == row.status)
        .values(
            status=body.status,
            reviewer=user.subject,
            details={**row.details, "reviewed": now()},
        )
    ).rowcount:
        raise HTTPException(409, "Location already changed")
    return {"status": body.status}


class Join(Strict):
    name: str = Field(min_length=1, max_length=60)


def event(db, s, key, user):
    row = lookup(db, s, key)
    if (
        row.owner == user.subject
        or row.details["status"] != "planned"
        or row.details["planned_on"]
        < datetime.now(ZoneInfo(s.meta_timezone)).date().isoformat()
        or not row.details.get("capacity")
    ):
        raise HTTPException(409, "This drive is closed to sign-ups")
    return row


@router.post("/drives/{key}/join")
def join(s: S, user: Current, key: str, body: Join, db=DB):
    # Serialize the count and insert per drive on SQLite and PostgreSQL.
    db.execute(
        update(drives)
        .where(drives.c.city == s.city, drives.c.id == key)
        .values(revision=drives.c.revision)
    )
    row = event(db, s, key, user)
    if (
        db.scalar(
            select(func.count()).select_from(members).where(members.c.drive == key)
        )
        >= row.details["capacity"]
    ):
        raise HTTPException(409, "All volunteer places are taken")
    try:
        db.execute(
            insert(members).values(
                id=uuid4().hex, drive=key, subject=user.subject, name=body.name
            )
        )
    except IntegrityError:
        raise HTTPException(409, "Already joined") from None
    return {"joined": True}


@router.post("/drives/{key}/leave")
def leave(s: S, user: Current, key: str, db=DB):
    lookup(db, s, key)
    if not db.execute(
        delete(members).where(
            members.c.drive == key,
            members.c.subject == user.subject,
            members.c.minutes.is_(None),
        )
    ).rowcount:
        raise HTTPException(409, "No open registration")
    return {"joined": False}


@router.get("/volunteers")
def counts(s: S, db=DB):
    return dict(
        db.execute(
            select(members.c.drive, func.count())
            .join(drives, drives.c.id == members.c.drive)
            .where(drives.c.city == s.city, drives.c.approved.is_(True))
            .group_by(members.c.drive)
        ).all()
    )


@router.get("/me/volunteers")
def contributions(s: S, user: Current, db=DB):
    rows = db.execute(
        select(
            members.c.id,
            members.c.drive,
            members.c.name,
            members.c.minutes,
            drives.c.details,
            drives.c.owner,
        )
        .join(drives, drives.c.id == members.c.drive)
        .where(
            drives.c.city == s.city,
            drives.c.approved.is_(True),
            (members.c.subject == user.subject) | (drives.c.owner == user.subject),
        )
    )
    return [
        {
            "id": r.id,
            "drive": r.drive,
            "name": r.name,
            "minutes": r.minutes,
            "organiser": r.owner == user.subject,
            "title": r.details["title"],
            "date": r.details.get("planted_on") or r.details["planned_on"],
            "status": r.details["status"],
        }
        for r in rows
    ]


class Attendance(Strict):
    minutes: int = Field(gt=0, le=1440)


@router.post("/drives/{key}/attendance/{member}")
def attendance(s: S, user: Current, key: str, member: str, body: Attendance, db=DB):
    row = lookup(db, s, key, owner=user.subject)
    if (
        not row.approved
        or row.details["status"] != "planted"
        or not db.execute(
            update(members)
            .where(
                members.c.drive == key,
                members.c.id == member,
                members.c.minutes.is_(None),
            )
            .values(minutes=body.minutes)
        ).rowcount
    ):
        raise HTTPException(409, "Confirm attendance once, after planting")
    return {"minutes": body.minutes}


def access(db, s, key, user, *, owner_only=False):
    table = places if key.startswith("place-") else drives
    identifier = key.removeprefix("place-")
    row = db.execute(
        select(table.c.owner, table.c.details).where(
            table.c.city == s.city,
            table.c.id == identifier,
            True if user.admin and not owner_only else table.c.owner == user.subject,
        )
    ).first()
    if not row:
        raise HTTPException(404, "Unknown record")
    return row


@router.get("/evidence/{key}/photos")
def gallery(s: S, user: Current, key: str, db=DB):
    access(db, s, key, user)
    return [
        {"id": r.id, "decision": r.decision, **r.details}
        for r in db.execute(
            select(photos.c.id, photos.c.details, photos.c.decision).where(
                photos.c.drive == key
            )
        )
    ]


@router.get("/evidence/{key}/photos/{photo}")
def picture(s: S, user: Current, key: str, photo: str, db=DB):
    access(db, s, key, user)
    jpeg = db.scalar(
        select(photos.c.jpeg).where(photos.c.drive == key, photos.c.id == photo)
    )
    if not jpeg:
        raise HTTPException(404, "Unknown photograph")
    return Response(jpeg, media_type="image/jpeg")


@router.post("/evidence/{key}/photos")
async def upload(
    s: S,
    user: Current,
    key: str,
    request: Request,
    stage: Literal["Before", "During", "After", "Survival"],
    lat: float = Header(ge=-90, le=90, alias="X-Lat"),
    lon: float = Header(ge=-180, le=180, alias="X-Lon"),
    accuracy: float = Header(gt=0, le=100000, alias="X-Accuracy"),
):
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > 600000:
            raise HTTPException(413, "Choose a smaller photograph")
    with request.app.state.engine.begin() as db:
        drive = access(db, s, key, user, owner_only=True)
        if not shape(s.wards[drive.details["area_id"]]["geometry"]).covers(
            Point(lon, lat)
        ):
            raise HTTPException(
                422, "Take the photo in the selected ward with location enabled"
            )
        db.execute(update(budget).where(budget.c.slot == 1).values(used=budget.c.used))
        if (
            db.scalar(
                select(func.count()).select_from(photos).where(photos.c.drive == key)
            )
            >= 8
        ):
            raise HTTPException(409, "Eight photos per record")
        try:
            with Image.open(io.BytesIO(data), formats=["JPEG"]) as image:
                if max(image.size) > 1600:
                    raise ValueError
                clean = ImageOps.exif_transpose(image).convert("RGB")
                clean.thumbnail((900, 900))
                out = io.BytesIO()
                clean.save(out, "JPEG", quality=74)
        except (OSError, ValueError, Image.DecompressionBombError):
            raise HTTPException(422, "Choose a valid small JPEG") from None
        jpeg = out.getvalue()
        if not db.execute(
            update(budget)
            .where(budget.c.slot == 1, budget.c.used + len(jpeg) <= 50000000)
            .values(used=budget.c.used + len(jpeg))
        ).rowcount:
            raise HTTPException(409, "Photo storage limit reached")
        db.execute(
            insert(photos).values(
                id=uuid4().hex,
                drive=key,
                jpeg=jpeg,
                details={
                    "stage": stage,
                    "lat": lat,
                    "lon": lon,
                    "accuracy": accuracy,
                    "uploaded": now(),
                },
            )
        )
    return {"saved": True}


@router.post("/admin/evidence/{key}/photos/{photo}")
def decide(
    s: S,
    user: Admin,
    key: str,
    photo: str,
    decision: Literal["accepted", "flagged"],
    db=DB,
):
    if access(db, s, key, user).owner == user.subject:
        raise HTTPException(403, "Another administrator must review this photo")
    if not db.execute(
        update(photos)
        .where(photos.c.drive == key, photos.c.id == photo)
        .values(reviewer=user.subject, decision=decision)
    ).rowcount:
        raise HTTPException(404, "Unknown photograph")
    return {"decision": decision}


@router.get("/admin/evidence")
def evidence(s: S, user: Admin, db=DB):
    rows = db.execute(
        select(drives.c.id, drives.c.details).where(
            drives.c.city == s.city,
            drives.c.approved.is_(True),
            drives.c.id.in_(select(photos.c.drive)),
        )
    )
    return [{"id": row.id, "title": row.details["title"]} for row in rows]
