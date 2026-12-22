import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import Insights from "./Insights";
import { changeHeadline, signedChange } from "./Temperature";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("uses the same precision for warming and cooling", () => {
  expect(changeHeadline("The site", 1.34)).toContain("1.3°C warmer");
  expect(changeHeadline("The site", -1.34)).toContain("1.3°C cooler");
  expect(signedChange(1.34)).toBe("+1.3°C");
  expect(signedChange(-1.34)).toBe("−1.3°C");
  expect(signedChange(0)).toBe("0.0°C");
});

it("shows only approved drives and separates missing observations from failed requests", async () => {
  const drives = ["early", "failed", "measured", "private"].map((id) => ({
    id,
    title: id,
    approved: id !== "private",
    status: "planted",
    planted_on: "2023-08-12",
  }));
  const fetcher = vi.fn(async (url: string) => {
    if (url.endsWith("/insights"))
      return Response.json({
        trend: [],
        changes: [],
        start: "03-01",
        end: "05-31",
        last_updated: "2026-08-01",
      });
    if (url.includes("/drives?")) return Response.json(drives);
    if (url.includes("/early/"))
      return Response.json({ message: "Too early to measure" });
    if (url.includes("/failed/")) return new Response(null, { status: 503 });
    return Response.json({
      site: { before_c: 30, after_c: 31, change_c: 1 },
      surroundings: { before_c: 31, after_c: 29, change_c: -2 },
      windows: [
        ["2022-03-01", "2022-05-31"],
        ["2024-03-01", "2024-05-31"],
      ],
      note: "Test note",
    });
  });
  vi.stubGlobal("fetch", fetcher);
  render(<Insights base="/test" city="City" onDrives={vi.fn()} />);
  await screen.findByText("The site was 1.0°C warmer");
  expect(screen.getByText(/ΔT \+2.0°C/)).toBeTruthy();
  expect(screen.getByText("−3.0°C")).toBeTruthy();
  expect(screen.getByText(/Before · 1 Mar 2022/)).toBeTruthy();
  expect(screen.getByText("Too early to measure")).toBeTruthy();
  expect(screen.getByText("Comparison unavailable")).toBeTruthy();
  expect(screen.queryByText("private")).toBeNull();
  expect(fetcher.mock.calls.some(([url]) => url.includes("/private/"))).toBe(
    false,
  );
});
