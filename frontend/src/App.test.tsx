import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import cities from "../../config/cities.json";
import App from "./App";

afterEach(() => {
  cleanup();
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
