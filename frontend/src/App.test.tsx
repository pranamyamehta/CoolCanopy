import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import cities from "../../config/cities.json";
import App from "./App";

afterEach(() => {
  cleanup();
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  localStorage.clear();
});

it("loads the configured city and distinguishes missing layers", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json(cities))
    .mockResolvedValueOnce(Response.json({ layers: [], last_updated: null }));
  vi.stubGlobal("fetch", fetcher);
  render(<App />);
  await screen.findByText("No temperature data yet");
  expect(fetcher.mock.calls[1][0]).toBe(
    "/api/v1/cities/" + cities[0].id + "/layers",
  );
  fireEvent.click(screen.getByRole("button", { name: "Green cover" }));
  expect(screen.getByRole("status").textContent).toBe(
    "No green cover data yet",
  );
});

it("offers a retry after service failure", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json(cities))
    .mockResolvedValueOnce(Response.json({ layers: [] }));
  vi.stubGlobal("fetch", fetcher);
  render(<App />);
  fireEvent.click(await screen.findByText("Try again"));
  await screen.findByText("No temperature data yet");
});

it("keeps public browsing usable when sign-in is unconfigured", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(Response.json(cities))
      .mockResolvedValueOnce(Response.json({ layers: [] }))
      .mockResolvedValueOnce(Response.json({ client_id: null })),
  );
  const show = vi.fn();
  render(<App />);
  const dialog = document.querySelector<HTMLDialogElement>(
    'dialog[aria-label="Account"]',
  )!;
  dialog.showModal = show;
  await screen.findByText("No temperature data yet");
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await screen.findByText("Google sign-in is unavailable.");
  expect(show).toHaveBeenCalledOnce();
  expect(
    document.querySelector("script[src*='accounts.google.com']"),
  ).toBeNull();
});

it("flags either metric below 90% and distinguishes recent and seasonal gaps", async () => {
  history.replaceState(null, "", "/?view=coverage");
  const layers = {
    release: "test",
    layers: ["temperature", "ndvi"],
    periods: ["current", "2021"],
    stale: true,
    last_updated: "2026-01-01",
  };
  const metric = {
    first: "2025-12-01",
    last: "2025-12-28",
    coverage: 0.9,
    recent: 0.9,
    mean: null,
  };
  const ward = { id: "a", name: "A", temperature: metric, ndvi: metric };
  const items = [
    ward,
    {
      ...ward,
      id: "b",
      name: "B",
      temperature: { ...metric, recent: 0.89999 },
    },
  ];
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(Response.json(cities))
      .mockResolvedValueOnce(Response.json(layers))
      .mockResolvedValueOnce(
        Response.json({ release: "test", total: 2, items }),
      )
      .mockResolvedValueOnce(Response.json(cities))
      .mockResolvedValueOnce(Response.json(layers))
      .mockResolvedValueOnce(
        Response.json({
          release: "test",
          total: 1,
          window: { start: "2021-03-01", end: "2021-05-31" },
          items: [{ ...ward, ndvi: { ...metric, coverage: 0.75 } }],
        }),
      ),
  );
  render(<App />);
  await screen.findAllByText("Observed 2025-12-01 – 2025-12-28");
  await screen.findByText("Total 90% · Last 90 days <90%");
  expect(screen.getAllByText("partial data")).toHaveLength(1);
  expect(screen.getByRole("alert").textContent).toContain(
    "last verified release",
  );
  fireEvent.click(screen.getByText("Partial only"));
  expect(screen.getByText("1 of 2 wards")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Observation period"), {
    target: { value: "2021" },
  });
  await screen.findByText("Season 75%");
  expect(screen.getByText("Season 2021-03-01 – 2021-05-31")).toBeTruthy();
  expect(screen.queryByText(/Observed /)).toBeNull();
  expect(screen.getByText("partial data")).toBeTruthy();
  expect(screen.queryByText(/Last 90 days/)).toBeNull();
});

it("uses published averages, resolves a verified alias and shows the hottest 10% including ties", async () => {
  const metric = {
    mean: 30,
    coverage: 1,
    recent: 1,
    first: "2025-11-01",
    last: "2025-12-20",
  };
  const ward = {
    id: "a",
    name: "A",
    aliases: ["match"],
    temperature: { ...metric, mean: 31 },
    ndvi: { ...metric, mean: 0.4 },
  };
  const municipality = { temperature: metric, ndvi: { ...metric, mean: 0.5 } };
  const layers = {
    release: "test",
    layers: ["temperature", "ndvi"],
    periods: ["current"],
    last_updated: "2026-01-01",
  };
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => {
      if (path.endsWith("/cities")) return Response.json(cities);
      if (path.endsWith("/layers")) return Response.json(layers);
      if (path.includes("/areas?"))
        return Response.json({
          release: "test",
          total: 1,
          items: [ward],
          hotspot_ids: ["a"],
          municipality,
        });
      if (path.includes("/drives?")) return Response.json([]);
      return new Response(null, { status: 503 });
    }),
  );
  render(<App />);
  await screen.findByText("30.0°C");
  expect(screen.getByText("Latest")).toBeTruthy();
  expect(screen.getByText("Data quality")).toBeTruthy();
  const legend = screen.getByRole("button", {
    name: /Ground surface temperature/,
  });
  expect(legend.textContent).toContain("Observed 1 Nov 2025 – 20 Dec 2025");
  expect(legend.textContent).toContain("Updated 1 Jan 2026");
  const toggle = screen.getByRole("button", { name: /Hottest 10% of wards/ });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(screen.getByText(/tied at the cutoff/)).toBeTruthy();
  await screen.findByText(/Map unavailable/);
  const input = screen.getByLabelText("Search areas");
  fireEvent.change(input, { target: { value: "Match" } });
  fireEvent.keyDown(input, { key: "Enter" });
  await screen.findByText("No approved drives here yet.");
  expect(location.search).toContain("ward=a");
  expect(screen.getByRole("combobox", { name: "Compare" })).toBeTruthy();
});

it("lets people retry Google configuration without closing the dialog", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json(cities))
    .mockResolvedValueOnce(Response.json({ layers: [] }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ client_id: null }));
  vi.stubGlobal("fetch", fetcher);
  render(<App />);
  const dialog = screen.getByLabelText("Account", {
    selector: "dialog",
  }) as HTMLDialogElement;
  dialog.showModal = () => {
    dialog.open = true;
  };
  await screen.findByText("No temperature data yet");
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  fireEvent.click(await screen.findByText("Retry sign-in"));
  await screen.findByText("Google sign-in is unavailable.");
  expect(fetcher).toHaveBeenCalledTimes(4);
});
