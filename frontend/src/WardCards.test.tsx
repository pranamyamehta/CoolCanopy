import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { WardCards, headline } from "./WardCards";
import type { Publication, Ward } from "./WardCoverage";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function ward(id: string, mean: number): Ward {
  return {
    id,
    name: id,
    temperature: { mean, coverage: 1 },
    ndvi: { mean: 0.3, coverage: 0.89 },
  };
}
const wards = [ward("A", 30), ward("B", 30), ward("C", 28), ward("D", 25)];
const data: Publication = {
  cityId: "test",
  city: "test",
  base: "/test",
  release: "one",
  period: "current",
  periods: ["current", "2021", "2023"],
  wards,
  municipality: ward("city", 27),
  boundary_version: "v",
  boundary_source: "test",
  sources: [],
  hotspotIds: [],
  last_updated: "",
  stale: false,
};
function response(release = "one") {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        release,
        start: "03-01",
        end: "05-31",
        priority: { A: 2 },
        total: 4,
        history: [
          { year: "2021", readings: { A: ward("A", 32) } },
          { year: "2023", readings: { A: ward("A", 33) } },
        ],
      }),
    ),
  );
}
it("compares published seasons, leaves a missing year blank and keeps latest separate", async () => {
  response();
  const { container, rerender } = render(
    <WardCards data={data} ward={wards[0]} heat />,
  );
  await screen.findByText("+1.0°C change");
  expect(screen.getByText("30.0°C")).toBeTruthy();
  expect(container.querySelectorAll(".ground .trend circle")).toHaveLength(2);
  expect(container.querySelector(".ground .trend line")).toBeNull();
  expect(screen.getByText("2 / 4")).toBeTruthy();
  expect(container.querySelector("summary")?.textContent).toContain(
    "partial data",
  );
  rerender(
    <WardCards data={{ ...data, period: "2021" }} ward={wards[0]} heat />,
  );
  expect(screen.getByText("2021 is the baseline.")).toBeTruthy();
  expect(container.querySelector(".trend")).toBeNull();
});

it("limits the comparison to three unique wards and links both exports to the selection", async () => {
  response();
  render(<WardCards data={data} ward={wards[0]} heat />);
  const select = screen.getByLabelText("Compare") as HTMLSelectElement;
  for (const value of ["B", "C"])
    fireEvent.change(select, { target: { value } });
  await screen.findByText("+1.0°C change");
  expect(select.disabled).toBe(true);
  expect(screen.getAllByText("1 / 4")).toHaveLength(2);
  expect(within(select).getAllByRole("option")).toHaveLength(2);
  expect(screen.getByText(/2.0°C hotter/)).toBeTruthy();
  for (const name of ["CSV", "GeoJSON"]) {
    const url = new URL(
      (screen.getByRole("link", { name }) as HTMLAnchorElement).href,
    );
    expect(url.searchParams.getAll("ids")).toEqual(["A", "B", "C"]);
    expect(url.searchParams.get("period")).toBe("current");
    expect(url.searchParams.get("release")).toBe("one");
    expect(url.searchParams.get("format")).toBe(name.toLowerCase());
  }
  fireEvent.click(screen.getByLabelText("Remove B"));
  await screen.findByText("+1.0°C change");
  expect(select.disabled).toBe(false);
  expect(screen.getAllByRole("article")).toHaveLength(2);
});
it("does not mix releases or announce a winner for missing or equal readings", async () => {
  response("another");
  render(<WardCards data={data} ward={wards[0]} heat />);
  await screen.findByText(/History and ranks unavailable/);
  expect(screen.queryByText("+1.0°C change")).toBeNull();
  expect(headline(wards.slice(0, 2), true)).toContain("alike");
  expect(headline([wards[0], { ...wards[1], ndvi: null }], false)).toContain(
    "unavailable",
  );
});

it("separates historical land cover from the period's NDVI", async () => {
  response();
  const w = {
    ...wards[0],
    low_vegetation: true,
    land_cover: {
      built_up: 0.25,
      vegetation: 0.65,
      water: 0.06,
      other: 0.04,
      coverage: 1,
    },
  };
  const source = {
    year: 2021,
    name: "ESA WorldCover",
    licence: "CC BY 4.0",
    url: "https://doi.org/10.5281/zenodo.7254221",
    retrieved: "2026-01-01",
  };
  render(
    <WardCards
      data={{
        ...data,
        land_cover_source: source,
        wards: [w, ...wards.slice(1)],
      }}
      ward={w}
      heat
    />,
  );
  await screen.findByText(/Low vegetation/);
  fireEvent.click(screen.getByText(/Land cover · 2021/));
  expect(screen.getByText("65.0%")).toBeTruthy();
  expect(screen.getByText(/CC BY 4.0/)).toBeTruthy();
});
