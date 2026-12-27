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


class Satellite(ApiTestCase):
    def test_context(self):
        from .backdrop import COLLECTION, composite

        expr = composite(
            [0, 0, 1, 1], date(2025, 1, 1), date(2025, 4, 1), "UTC"
        ).serialize()
        assert COLLECTION in expr and "SCL" in expr and "Image.visualize" in expr


def test_smaller_sites_preserve_original_checks():
    from .candidates import patch_sizes

    mask = np.ones((3, 12))
    mask[:, 3] = 0
    mask[0, 6:9] = 0
    mask[2, 6:9] = 0
    mask[1, 10] = -9999
    sizes, offset = patch_sizes(mask)
    assert sizes.tolist() == [[30, 20, 10, 0]]
    assert (sizes == 30).tolist() == eligible(mask).tolist()
    assert offset[0, 1].tolist() == [0.5, -0.5]


def test_alignment_and_gaps(tmp_path):
    from PIL import Image
    from rasterio.transform import from_origin

    from .backdrop import encode

    tile = {"vis_" + c: np.ones((12, 12)) * 100 for c in ("red", "green", "blue")}
    tile["vis_red"][:6, :] = -9999
    path = tmp_path / "frame.webp"
    bounds = encode(tile, from_origin(0, 120, 30, 30), "EPSG:3857", path)
    assert bounds[0] == 0 and bounds[2] > 0
    with Image.open(path) as im:
        assert (
            im.size == (12, 12)
            and im.getpixel((1, 1))[3] == 0
            and im.getpixel((8, 8))[3] == 255
        )
