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

it("maps tied hottest wards to the red end and highest vegetation to green", () => {
  const hot = ward("a", 32, 0.2);
  const tied = ward("b", 32, 0.3);
  const cool = ward("c", 25, 0.5);
  const wards = [hot, cool, tied];
  const heat = range(wards, true);
  expect(shade(hot, true, heat)).toBe("#af302b");
  expect(shade(tied, true, heat)).toBe(palette(true).at(-1));
  expect(shade(cool, true, heat)).toBe("#148567");
  expect(shade(cool, false, range(wards, false))).toBe("#148567");
  expect(shade({ ...hot, temperature: null }, true, heat)).toBe("#929e99");
});

it("reverses the original heat colours for vegetation and matches the legend", () => {
  const stops = [
    "#148567",
    "#64b888",
    "#add47e",
    "#e5e281",
    "#ffd16a",
    "#ffa34e",
    "#fa753b",
    "#df492c",
    "#af302b",
  ];
  expect(palette(true)).toEqual(stops);
  expect(palette(false)).toEqual([...stops].reverse());
  stops.forEach((color, i) => {
    const w = ward(String(i), 24 + i, 1 - i / 8);
    expect(shade(w, true, [24, 32])).toBe(color);
    expect(shade(w, false, [0, 1])).toBe(color);
  });
});
