import type { Ward } from "./WardCoverage";

export function matches(w: Ward, text: string) {
  const q = text.toLowerCase().trim();
  return [w.name, w.id, w.ward_no, w.corporation, ...(w.aliases ?? [])].some(
    (v) =>
      String(v ?? "")
        .toLowerCase()
        .includes(q),
  );
}
export const temp = (w: Ward) => w.temperature?.mean;
export const vegetation = (w: Ward) => w.ndvi?.mean;
export function reading(w: Ward, heat: boolean) {
  const n = heat ? temp(w) : vegetation(w);
  return n == null ? "Unavailable" : heat ? n.toFixed(1) + "°C" : n.toFixed(2);
}
export function partial(w: Ward) {
  return [w.temperature, w.ndvi].some(
    (m) => m && (m.coverage < 0.9 || (m.recent != null && m.recent < 0.9)),
  );
}
export function range(wards: Ward[], heat: boolean) {
  const vals = wards
    .map(heat ? temp : vegetation)
    .filter((v): v is number => v != null);
  return [Math.min(...vals), Math.max(...vals)];
}
// ColorBrewer sequential YlOrRd and YlGn (low to high).
const heatScale = [
  "#ffffcc",
  "#ffeda0",
  "#fed976",
  "#feb24c",
  "#fd8d3c",
  "#fc4e2a",
  "#e31a1c",
  "#bd0026",
  "#800026",
];
const vegetationScale = [
  "#ffffe5",
  "#f7fcb9",
  "#d9f0a3",
  "#addd8e",
  "#78c679",
  "#41ab5d",
  "#238443",
  "#006837",
  "#004529",
];
export function palette(heat: boolean) {
  return heat ? heatScale : vegetationScale;
}
export function shade(w: Ward, heat: boolean, [lo, hi]: number[]) {
  const n = heat ? temp(w) : vegetation(w);
  if (n == null) return "#929e99";
  const colors = palette(heat);
  const position =
    (hi === lo ? 0.5 : (n - lo) / (hi - lo)) * (colors.length - 1);
  const start = Math.floor(position);
  if (start === position) return colors[start];
  // Match the legend's sRGB interpolation without rounding ward measurements.
  return (
    "#" +
    [1, 3, 5]
      .map((i) => {
        const a = parseInt(colors[start].slice(i, i + 2), 16);
        const b = parseInt(colors[start + 1].slice(i, i + 2), 16);
        return Math.round(a + (position - start) * (b - a))
          .toString(16)
          .padStart(2, "0");
      })
      .join("")
  );
}
export function shortDate(s: string) {
  return new Date(s.slice(0, 10) + "T00:00:00Z").toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}
