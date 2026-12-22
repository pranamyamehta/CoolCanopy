import { expect, it } from "vitest";
import { palette, range, shade } from "./wardMetrics";
import type { Ward } from "./WardCoverage";

function ward(id: string, temperature: number, ndvi: number): Ward {
  return {
    id,
    name: id,
    temperature: { mean: temperature, coverage: 1 },
    ndvi: { mean: ndvi, coverage: 1 },
  };
}

it("uses the darkest red for every hottest ward and green only for vegetation", () => {
  const hot = ward("a", 32, 0.2);
  const tied = ward("b", 32, 0.3);
  const cool = ward("c", 25, 0.5);
  const wards = [hot, cool, tied];
  const heat = range(wards, true);
  expect(shade(hot, true, heat)).toBe("#800026");
  expect(shade(tied, true, heat)).toBe(palette(true).at(-1));
  expect(shade(cool, true, heat)).toBe("#ffffcc");
  expect(shade(cool, false, range(wards, false))).toBe("#004529");
  expect(shade({ ...hot, temperature: null }, true, heat)).toBe("#929e99");
});

it("keeps the heat ramp in descending luminance order", () => {
  const luminance = palette(true).map((color) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(color.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  });
  for (let i = 1; i < luminance.length; i++)
    expect(luminance[i]).toBeLessThan(luminance[i - 1]);
});
