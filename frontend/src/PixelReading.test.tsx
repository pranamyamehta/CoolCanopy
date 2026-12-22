import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import type CityMap from "./CityMap";
import cities from "../../config/cities.json";
import App from "./App";
import { PixelReading } from "./PixelReading";

vi.mock("./CityMap", () => ({
  default: ({ data, pick }: ComponentProps<typeof CityMap>) => (
    <button onClick={() => pick(data.wards[0], { lat: 1, lng: 2 })}>
      Select on {data.release}
    </button>
  ),
}));

afterEach(() => {
  cleanup();
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

const pixel = {
  value: 0,
  observed: "2025-01-01",
  cutoff: "2025-01-02",
  age_days: 1,
  scene: "test",
  older: false,
};

async function selectPoint(
  outcome: "value" | "conflict" | "unchanged" | "offline" | "missing",
) {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const urls: string[] = [];
  let release = "first";
  let checks = 0;
  const metric = { mean: 1, coverage: 1 };
  const ward = { id: "ward", name: "Ward", ndvi: metric, temperature: metric };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => {
      if (path.endsWith("/cities")) return Response.json(cities);
      if (path.endsWith("/layers")) {
        checks++;
        return Response.json({
          layers: ["temperature", "ndvi"],
          release,
          periods: ["current"],
          last_updated: "2025-01-02",
        });
      }
      if (path.includes("/areas?"))
        return Response.json({
          items: [ward],
          total: 1,
          municipality: ward,
          release,
        });
      if (path.includes("/drives?")) return Response.json([]);
      if (path.includes("/ward-insights?"))
        return Response.json({ release, priority: {}, history: [], total: 1 });
      if (path.includes("/observation?")) {
        urls.push(path);
        if (outcome === "offline") return new Response(null, { status: 503 });
        if (outcome === "missing") return Response.json({ observation: null });
        if (path.includes("release=first") || outcome === "conflict") {
          if (outcome !== "unchanged") release = "second";
          return Response.json({ detail: "Release changed" }, { status: 409 });
        }
        return Response.json({ observation: pixel });
      }
      throw Error(path);
    }),
  );
  render(<App />);
  fireEvent.click(await screen.findByText("Select on first"));
  return { urls, checks: () => checks };
}

it("switches the entire map once and keeps the point, including a zero reading", async () => {
  const { urls, checks } = await selectPoint("value");
  await screen.findByText("Selected pixel · 0.0°C");
  expect(screen.getByText("Select on second")).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "CSV" }).getAttribute("href"),
  ).toContain("release=second");
  expect(urls).toHaveLength(2);
  expect(urls[0].replace("release=first", "release=second")).toBe(urls[1]);
  expect(checks()).toBe(2);
});

it.each(["conflict", "unchanged", "offline"] as const)(
  "stops automatically on %s",
  async (outcome) => {
    const { urls, checks } = await selectPoint(outcome);
    await screen.findByRole("button", { name: "Retry" });
    expect(urls).toHaveLength(outcome === "conflict" ? 2 : 1);
    expect(checks()).toBe(outcome === "offline" ? 1 : 2);
  },
);

it("shows missing coverage without refreshing the map", async () => {
  const { urls, checks } = await selectPoint("missing");
  await screen.findByText("No satellite value for this spot");
  expect(urls).toHaveLength(1);
  expect(checks()).toBe(1);
});

it("ignores an obsolete point response when the user selects another spot", async () => {
  const refreshRelease = vi.fn();
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce(Response.json({ observation: pixel })),
  );
  const { rerender } = render(
    <PixelReading url="/one" heat={false} refreshRelease={refreshRelease} />,
  );
  rerender(
    <PixelReading url="/two" heat={false} refreshRelease={refreshRelease} />,
  );
  finish(new Response(null, { status: 409 }));
  await screen.findByText("Selected pixel · 0.00 NDVI");
  expect(refreshRelease).not.toHaveBeenCalled();
});
