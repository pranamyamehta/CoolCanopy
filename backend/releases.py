"""Import published snapshots without touching the application checkout."""

import hashlib
import json
import logging
import math
import os
import re
import shutil
import subprocess
from datetime import date, datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from time import time

from filelock import FileLock

from . import candidates, landcover
from .maps import METRICS, boundaries, read
from .raster import imagery_id

log = logging.getLogger(__name__)


def git(*args):
    return subprocess.run(
        ["git", *args],
        capture_output=True,
        text=True,
        check=True,
        timeout=120,
        env={**os.environ, "GIT_TERMINAL_PROMPT": "0"},
    ).stdout.strip()


def check_period(folder, wards, settings, current):
    info = read(folder / "metadata.json")
    start, end = date.fromisoformat(info["start"]), date.fromisoformat(info["end"])
    rows = read(folder / "areas.json")
    if len(rows) != len(wards) + 1 or {r["id"] for r in rows} != set(wards) | {None}:
        raise ValueError("Incomplete ward list")
    for row in rows:
        for key in METRICS:
            m = row[key]
            minimum = settings["min_total" if current else "min_season"]
            if not math.isfinite(m["mean"]) or not minimum <= m["coverage"] <= 1:
                raise ValueError("Invalid ward measurements")
            if current and not (
                settings["min_recent"] <= m["recent"] <= m["coverage"]
                and start
                <= date.fromisoformat(m["first"])
                <= date.fromisoformat(m["last"])
                <= end
            ):
                raise ValueError("Invalid recent coverage or observation dates")
    tiles = read(folder / "tiles.json")
    if (
        not tiles
        or len({t["file"] for t in tiles}) != info["tiles"]
        or len(tiles) != info["tiles"]
    ):
        raise ValueError("Incomplete tiles")
    for tile in tiles:
        if not re.fullmatch(r"-?\d+_-?\d+\.tif", tile["file"]):
            raise ValueError("Unexpected tile name")
        if (
            hashlib.sha256((folder / tile["file"]).read_bytes()).hexdigest()
            != tile["sha256"]
        ):
            raise ValueError("Tile checksum mismatch")
    return start, end


def validate(root, config, cities, pointer):
    if (
        not re.fullmatch("[a-f0-9]{32}", pointer["release"])
        or not datetime.fromisoformat(pointer["last_updated"]).tzinfo
    ):
        raise ValueError("Invalid release pointer")
    images = {}
    for city in cities:
        folder = root / "releases" / pointer["release"] / city
        settings, wards = boundaries(config, city)
        meta = read(folder / "metadata.json")
        if (
            meta["city"]["id"] != city
            or meta["crs"] != settings["grid_crs"]
            or any(
                meta["config"][k] != settings[k]
                for k in (
                    "wards",
                    "municipality",
                    "sites",
                    "season_start",
                    "season_end",
                )
            )
        ):
            raise ValueError("Incompatible release configuration")
        cover_file = folder / "land-cover.json"
        if "land_cover" in meta or cover_file.exists():
            cover = read(cover_file)
            landcover.validate(cover, settings, wards)
            expected_cover = {
                **landcover.SOURCE,
                "retrieved": cover["retrieved"],
                "sha256": hashlib.sha256(cover_file.read_bytes()).hexdigest(),
            }
            if meta.get("land_cover") != expected_cover:
                raise ValueError("Invalid land cover metadata")
        candidates.validate(folder, meta, wards)
        if "backdrop" in meta:
            from PIL import Image

            frames = meta["backdrop"]["frames"]
            if not frames or meta["backdrop"]["end"] != meta["cutoff"]:
                raise ValueError("Missing satellite background")
            for frame in frames:
                west, south, east, north = frame["bounds"]
                if not (
                    -180 <= west < east <= 180
                    and -90 <= south < north <= 90
                    and re.fullmatch(r"rgb--?\d+--?\d+\.webp", frame["file"])
                ):
                    raise ValueError("Invalid satellite frame")
                with Image.open(folder / frame["file"], formats=["WEBP"]) as image:
                    image.load()
        cutoff = date.fromisoformat(meta["cutoff"])
        start, end = settings["season_start"], settings["season_end"]
        expected = {"current": cutoff}
        for year in range(2021, cutoff.year + 1):
            last = date.fromisoformat(f"{year + int(end < start)}-{end}")
            if last <= cutoff:
                expected[str(year)] = last
        if set(meta["periods"]) != set(expected):
            raise ValueError("Incomplete seasonal history")
        for period, last in expected.items():
            first, actual = check_period(
                folder / period, wards, settings, period == "current"
            )
            method = read(folder / period / "metadata.json")["method"]
            if method != (
                "latest clear" if period == "current" else "per-pixel median"
            ):
                raise ValueError("Incompatible observation method")
            if actual != last or (
                period != "current" and first.isoformat() != f"{period}-{start}"
            ):
                raise ValueError("Incompatible observation window")
        ranks = read(folder / "rankings.json")
        if {r["id"] for r in ranks} != set(wards) or len(ranks) != len(wards):
            raise ValueError("Incomplete ward rankings")
        if not isinstance(read(folder / "sites.json")["rankings"], list):
            raise TypeError("Invalid site rankings")

        current = folder / "current"
        images[city] = {
            "newest": max(
                row[m]["last"] for row in read(current / "areas.json") for m in METRICS
            ),
            "identity": imagery_id(current, read(current / "tiles.json")),
        }
    if "images" in pointer and pointer["images"] != images:
        raise ValueError("Release imagery does not match manifest")
    pointer["images"] = images


def validate_pair(root, config, cities, pointer):
    validate(root, config, cities, pointer)
    if "previous" in pointer:
        prior = pointer["previous"]
        if (
            "previous" in prior
            or prior["release"] == pointer["release"]
            or datetime.fromisoformat(prior["last_updated"])
            >= datetime.fromisoformat(pointer["last_updated"])
        ):
            raise ValueError("Invalid previous release")
        validate(root, config, cities, prior)


def pair(pointer):
    return [pointer, pointer["previous"]] if "previous" in pointer else [pointer]


def install(root, config, cities, source):
    marker = root / "latest.json"
    previous = read(marker) if marker.exists() else {}
    head = git("ls-remote", "--exit-code", source, "refs/heads/map-data").split()[0]
    if (
        previous.get("commit") == head
        and "images" in previous
        and all((root / "releases" / p["release"]).is_dir() for p in pair(previous))
    ):
        return
    with TemporaryDirectory(dir=root) as temp:
        stage = Path(temp) / "snapshot"
        git(
            "clone",
            "--depth=1",
            "--single-branch",
            "--branch",
            "map-data",
            "--",
            source,
            str(stage),
        )
        if git("-C", str(stage), "rev-parse", "HEAD") != head or any(
            p.is_symlink() for p in stage.rglob("*")
        ):
            raise ValueError("Release changed during download or contains a symlink")
        pointer = read(stage / "latest.json")
        validate_pair(stage, config, cities, pointer)
        release = pointer["release"]
        if previous and datetime.fromisoformat(
            previous["last_updated"]
        ) > datetime.fromisoformat(pointer["last_updated"]):
            raise ValueError("Refusing older snapshot")
        retained = {p["release"] for p in pair(pointer)}
        for entry in pair(pointer):
            target = root / "releases" / entry["release"]
            target.parent.mkdir(exist_ok=True)
            if not target.exists():
                (stage / "releases" / entry["release"]).rename(target)
            else:
                validate(root, config, cities, entry)
                (target / ".retired").unlink(missing_ok=True)
        pointer.update(commit=head, upstream_failed=(stage / "failure.json").exists())
        pending = Path(temp) / "latest.json"
        pending.write_text(json.dumps(pointer), encoding="utf8")
        pending.replace(marker)
        log.info("Loaded map release %s", release)
    # Only retire downloads managed here, allowing ongoing readers a grace period.
    if previous.get("commit"):
        for entry in pair(previous):
            old = root / "releases" / entry["release"]
            if old.is_dir() and old.name not in retained:
                (old / ".retired").touch()
    for retired in (root / "releases").glob("*/.retired"):
        if (
            retired.parent.name not in retained
            and retired.stat().st_mtime < time() - 86400
        ):
            shutil.rmtree(retired.parent)


def refresh(root, config, cities, source):
    try:
        root.mkdir(parents=True, exist_ok=True)
        with FileLock(str(root / ".sync.lock"), timeout=150):
            try:
                install(root, config, cities, source)
            except Exception:
                (root / ".sync-failed").touch()
                raise
            (root / ".sync-failed").unlink(missing_ok=True)
    except Exception:
        log.exception("Map sync failed. Keeping the last verified release.")
        return False
    return True
