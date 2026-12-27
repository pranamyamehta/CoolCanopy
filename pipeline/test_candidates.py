from datetime import date

import numpy as np
from ee.apitestcase import ApiTestCase

from .candidates import SOURCES, eligible, screen, shortlist


class Expressions(ApiTestCase):
    def test_screen(self):
        query = screen(
            [0, 0, 1, 1], date(2025, 1, 1), date(2025, 4, 1), "UTC"
        ).serialize()
        for source in SOURCES:
            assert source["collection"] in query
        assert "Image.paint" in query
        assert "grass" in query


def test_requires_all_nine_and_no_missing_cells():
    mask = np.ones((6, 6))
    mask[0, 0], mask[5, 5] = 0, -9999
    assert eligible(mask).tolist() == [[False, True], [True, False]]


def test_rank_and_spacing():
    points = [
        {"x": x, "y": 0, "temperature": t, "ndvi": v}
        for x, t, v in [
            (0, 30, 0.4),
            (30, 31, 0.2),
            (180, 28, 0.3),
            (330, 29, 0.4),
            (500, 27, 0.5),
        ]
    ]
    assert [p["x"] for p in shortlist(points)] == [30, 180, 330]
    assert shortlist([]) == []
