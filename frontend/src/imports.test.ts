import { expect, it } from "vitest";

// Vite tries .ts before .tsx. On Windows ./Explore can match explore.ts.
it("keeps module names distinct on case-insensitive filesystems", () => {
  const files = Object.keys(import.meta.glob("./**/*.{ts,tsx,js,jsx}"));
  const names = files.map((path) => path.replace(/\.[^.]+$/, "").toLowerCase());
  expect(new Set(names).size).toBe(files.length);
});
