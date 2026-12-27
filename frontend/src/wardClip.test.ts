import { expect, it } from "vitest";
import L from "leaflet";
import { wardClip } from "./wardClip";

it("projects longitude and latitude to frame percentages, retaining holes and islands", () => {
  const ring = (a: number, b: number) => [
    [a, a],
    [b, a],
    [b, b],
    [a, b],
    [a, a],
  ];
  const bounds = L.latLngBounds([0, 0], [60, 60]);
  const clip = wardClip(
    {
      type: "MultiPolygon",
      coordinates: [[ring(0, 30), ring(5, 10)], [ring(40, 60)]],
    },
    bounds,
  );
  expect(clip.startsWith("polygon(evenodd, ")).toBe(true);
  expect(clip).toContain("0.000000% 100.000000%");
  expect(clip).toContain("100.000000% 0.000000%");
  expect(clip).toContain("8.333333%");
  expect(clip).toContain("66.666667%");
  // Web Mercator latitude is nonlinear.
  expect(clip).not.toContain("50.000000% 50.000000%");
  expect(clip.split(",")).toHaveLength(19);
});
