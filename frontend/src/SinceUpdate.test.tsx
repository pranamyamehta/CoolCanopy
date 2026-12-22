import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { SinceUpdate, type Update } from "./SinceUpdate";

afterEach(cleanup);
const pair: Update = {
  previous: { release: "first", checked: "2026-04-01", newest: "2026-03-25" },
  current: { release: "second", checked: "2026-04-08", newest: "2026-03-25" },
  same: true,
  wards: [],
};

it("waits for a previous release and suppresses unchanged imagery", () => {
  const { rerender } = render(<SinceUpdate base="/city" data={null} />);
  expect(screen.queryByRole("link")).toBeNull();
  rerender(<SinceUpdate base="/city" data={pair} />);
  expect(screen.getByText("No new imagery since the last update")).toBeTruthy();
  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.getByText(/Checked 1 Apr 2026/)).toBeTruthy();
  expect(screen.getByText(/Checked 8 Apr 2026/)).toBeTruthy();
  expect(screen.getAllByText(/Newest image · 25 Mar/)).toHaveLength(2);
  const download = screen.getByRole("link", { name: "Previous release CSV" });
  expect(download.getAttribute("href")).toContain(
    "release=first&previous=true&format=csv",
  );
});

it("filters by movement and ward even when the newest dates match", () => {
  render(
    <SinceUpdate
      base="/city"
      data={{
        ...pair,
        same: false,
        wards: [
          {
            id: "1",
            name: "A",
            movement: "Entered",
            temperature: 1,
            ndvi: -0.01,
            partial: true,
          },
          {
            id: "2",
            name: "B",
            movement: "Left",
            temperature: -2,
            ndvi: 0.02,
            partial: false,
          },
        ],
      }}
    />,
  );
  expect(screen.getByText("Partial data")).toBeTruthy();
  expect(screen.getByText("−0.010")).toBeTruthy();
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "Left" } });
  expect(screen.queryByText("Entered hottest 10%")).toBeNull();
  expect(screen.getByText("−2.0°C")).toBeTruthy();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "1" } });
  expect(screen.getByText("No matching wards.")).toBeTruthy();
});
