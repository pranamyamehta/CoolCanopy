from datetime import date

import numpy as np
from ee.apitestcase import ApiTestCase


class Satellite(ApiTestCase):
    def test_context(self):
        from .backdrop import COLLECTION, composite

        expr = composite(
            [0, 0, 1, 1], date(2025, 1, 1), date(2025, 4, 1), "UTC"
        ).serialize()
        assert COLLECTION in expr and "SCL" in expr and "Image.visualize" in expr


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
