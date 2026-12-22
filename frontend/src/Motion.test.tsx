import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { Count, Timeline } from "./Motion";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const periods = ["current", "2026", "2021", "2023"];
it("plays only published years, waits for the data and stops at the end", () => {
  const change = vi.fn();
  const view = (period: string, waiting = false) => (
    <Timeline
      periods={periods}
      period={period}
      change={change}
      waiting={waiting}
    />
  );
  const { rerender } = render(view("current"));
  fireEvent.click(screen.getByLabelText("Play years"));
  expect(change).toHaveBeenCalledWith("2021");
  rerender(view("2021", true));
  act(() => vi.advanceTimersByTime(5000));
  expect(change).toHaveBeenCalledTimes(1);
  rerender(view("2021"));
  act(() => vi.advanceTimersByTime(1600));
  expect(change).toHaveBeenLastCalledWith("2023");
  rerender(view("2023"));
  act(() => vi.advanceTimersByTime(1600));
  expect(change).toHaveBeenLastCalledWith("2026");
  rerender(view("2026"));
  expect(screen.getByLabelText("Play years")).toBeTruthy();
  expect(screen.getByRole("slider").getAttribute("aria-valuetext")).toBe(
    "2026",
  );
});

it("cancels pending year changes on pause or manual selection", () => {
  const change = vi.fn();
  render(
    <Timeline
      periods={periods}
      period="2021"
      change={change}
      waiting={false}
    />,
  );
  fireEvent.click(screen.getByLabelText("Play years"));
  fireEvent.click(screen.getByLabelText("Pause years"));
  act(() => vi.advanceTimersByTime(3000));
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText("Play years"));
  fireEvent.change(screen.getByRole("slider"), { target: { value: "2" } });
  act(() => vi.advanceTimersByTime(3000));
  expect(change).toHaveBeenCalledExactlyOnceWith("2026");
});

it("shows the final reading immediately for reduced motion", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const { container } = render(<Count value={3.75} digits={2} suffix="°C" />);
  expect(container.querySelector("[aria-hidden]")?.textContent).toBe("3.75°C");
  expect(container.querySelector(".sr-only")?.textContent).toBe("3.75°C");
});
