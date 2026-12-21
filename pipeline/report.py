"""Print actual observation ranges and coverage without promoting an audit."""

import argparse
import json
import zipfile
from pathlib import Path


def report(root):
    pointer = root / "latest.json"
    if pointer.is_file():
        manifest = json.loads(pointer.read_bytes())
        releases = [root / "releases" / manifest["release"]]
        print("Snapshot prepared", manifest["last_updated"])
    else:
        releases = list((root / "releases").iterdir())
        print("## Audit only — no map published")
    found = False
    for release in releases:
        for city in release.iterdir():
            if not (city / "metadata.json").is_file():
                continue
            found = True
            meta = json.loads((city / "metadata.json").read_bytes())
            missing = [
                key
                for key in ("min_recent", "min_total", "min_season")
                if meta["config"].get(key) is None
            ]
            print(f"\n## {city.name} · cutoff {meta['cutoff']}\n")
            if missing:
                print(
                    "Publication blocked by unset limits: " + ", ".join(missing) + ".\n"
                )
            print(
                "Current dates are actual observation ranges. Yearly dates are comparison windows. Recent means at most 90 days old.\n"
            )
            print(
                "| Period | Metric | Observation dates or seasonal window | Valid | Recent | Older | Missing | Lowest ward coverage | Lowest recent ward coverage |"
            )
            print("|---|---|---|---:|---:|---:|---:|---:|---:|")
            for period in meta["periods"]:
                folder = city / period
                info = json.loads((folder / "metadata.json").read_bytes())
                rows = json.loads((folder / "areas.json").read_bytes())
                for metric in ("temperature", "ndvi"):
                    values = next(row[metric] for row in rows if row["id"] is None)
                    dates = (
                        (values.get("first"), values.get("last"))
                        if period == "current"
                        else (info["start"], info["end"])
                    )
                    date_range = (
                        " to ".join(dates) if all(dates) else "No valid observations"
                    )
                    percents = [
                        f"{values[k]:.2%}" if k in values else "—"
                        for k in ("coverage", "recent", "older", "missing")
                    ]
                    worst = min(
                        row[metric]["coverage"] for row in rows if row["id"] is not None
                    )
                    recent = "—"
                    if period == "current":
                        recent = format(
                            min(
                                row[metric]["recent"]
                                for row in rows
                                if row["id"] is not None
                            ),
                            ".2%",
                        )
                    print(
                        f"| {period} | {metric} | {date_range} | {' | '.join(percents)} | {worst:.2%} | {recent} |"
                    )
    if not found:
        raise SystemExit("No complete city metadata found.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    source = parser.parse_args().source
    if source.is_file():
        with zipfile.ZipFile(source) as archive:
            report(zipfile.Path(archive))
    elif (source / "releases").is_dir():
        report(source)
    else:
        parser.error("Provide the audit ZIP or a directory containing releases/")
