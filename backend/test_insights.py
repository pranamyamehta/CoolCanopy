from types import SimpleNamespace

from .maps import insights


def test_insights_skip_incompatible_seasons_and_low_coverage():
    def window(year):
        return {
            "start": year + ("-04-01" if year == "2022" else "-03-01"),
            "end": year + "-05-31",
            "method": "per-pixel median",
        }

    def rows(year):
        assert year in {"2021", "2024"}
        return {
            key: {
                "temperature": {
                    "coverage": 0.74 if key == "low" else 0.9,
                    "mean": value,
                }
            }
            for key, value in [
                (None, 30),
                ("low", 31),
                ("eligible", 30 if year == "2021" else 29),
            ]
        }

    snapshot = SimpleNamespace(
        require=lambda: None,
        window=window,
        rows=rows,
        publication={"release": "test", "last_updated": "", "stale": True},
        meta={
            "periods": ["current", "2021", "2022", "2024"],
            "cutoff": "2024-06-01",
            "config": {
                "season_start": "03-01",
                "season_end": "05-31",
                "min_season": 0.75,
            },
        },
        wards={
            key: {"properties": {"name": key}} for key in ("eligible", "low", "missing")
        },
    )
    result = insights(snapshot)
    assert result["stale"]
    assert [t["temperature"] for t in result["trend"][1:3]] == [None, None]
    assert [(r["id"], r["change"]) for r in result["changes"]] == [("eligible", -1)]
