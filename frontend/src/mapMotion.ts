import L from "leaflet";
import type { FeatureCollection, Polygon } from "geojson";
import type { Publication } from "./WardCoverage";
import { range, temp } from "./wardMetrics";
import countries from "../../config/intro.json";

type Country = (typeof countries)[keyof typeof countries];
const views: Record<string, Country> = countries;
let opened = false;
export type Opening = { view: Country; land: FeatureCollection<Polygon> };

export async function loadOpening(cityId: string, signal: AbortSignal) {
  const view = views[cityId];
  if (
    opened ||
    !view ||
    matchMedia("(prefers-reduced-motion: reduce)").matches ||
    new URLSearchParams(location.search).has("ward")
  )
    return;
  try {
    const result = await fetch("/land-110m.geojson", {
      signal: AbortSignal.any([signal, AbortSignal.timeout(1200)]),
    });
    if (result.ok) return { view, land: await result.json() } as Opening;
  } catch {
    /* The optional coastline must never block the map. */
  }
}

function canvas(map: L.Map) {
  const { x, y } = map.getSize();
  const el = document.createElement("canvas");
  el.className = "map-frame";
  el.width = x;
  el.height = y;
  return el;
}

// Snapshot the already projected paths once. Only the resulting opacity or
// transform animates, so no polygon needs to be reprojected on animation frames.
function capture(map: L.Map, layers: L.Polygon[], outline = false) {
  const frame = canvas(map);
  const ctx = frame.getContext("2d")!;
  const origin = map.layerPointToContainerPoint(L.point(0, 0));
  ctx.translate(origin.x, origin.y);
  ctx.lineJoin = "round";
  for (const layer of layers) {
    const path = layer.getElement()?.getAttribute("d");
    if (!path) continue;
    const shape = new Path2D(path);
    const style = layer.options;
    if (!outline) {
      ctx.fillStyle = style.fillColor!;
      ctx.fill(shape, "evenodd");
    }
    ctx.setLineDash(style.dashArray ? [3, 3] : []);
    ctx.strokeStyle = style.color!;
    ctx.lineWidth = outline ? 5 : style.weight!;
    ctx.stroke(shape);
  }
  return frame;
}

export function pulse(map: L.Map, layers: L.Polygon[]) {
  const frame = capture(map, layers, true);
  frame.classList.add("outline-pulse");
  map.getContainer().append(frame);
  return frame;
}

export function crossfade(map: L.Map, layers: L.Polygon[]) {
  const frame = capture(map, layers);
  map.getContainer().append(frame);
  const fade = frame.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: 280,
    easing: "ease-out",
    fill: "forwards",
  });
  fade.onfinish = () => frame.remove();
  return frame;
}

function overview(
  map: L.Map,
  opening: Opening,
  center: L.LatLng,
  city: string,
) {
  const frame = canvas(map);
  const ctx = frame.getContext("2d")!;
  const { view, land } = opening;
  const styles = getComputedStyle(map.getContainer());
  const project = (lat: number, lon: number) => map.project([lat, lon], 0);
  const [sw, ne] = view.viewport.map(([lat, lon]) => project(lat, lon));
  const scale =
    Math.min(frame.width / (ne.x - sw.x), frame.height / (sw.y - ne.y)) * 0.86;
  const mid = sw.add(ne).divideBy(2);
  function point(lat: number, lon: number) {
    return project(lat, lon)
      .subtract(mid)
      .multiplyBy(scale)
      .add(map.getSize().divideBy(2));
  }
  ctx.fillStyle = styles.getPropertyValue("--surface");
  ctx.strokeStyle = styles.getPropertyValue("--line");
  for (const feature of land.features) {
    ctx.beginPath();
    for (const ring of feature.geometry.coordinates) {
      ring.forEach(([lon, lat], i) => {
        const { x, y } = point(lat, lon);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();
    }
    ctx.fill("evenodd");
    ctx.stroke();
  }
  const label = point(view.label[0], view.label[1]);
  const pin = point(center.lat, center.lng);
  ctx.fillStyle = styles.getPropertyValue("--accent");
  ctx.textAlign = "center";
  ctx.font = "800 22px sans-serif";
  ctx.fillText(view.country, label.x, label.y);
  ctx.beginPath();
  ctx.arc(pin.x, pin.y, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = "bold 14px sans-serif";
  ctx.fillText(city, pin.x, pin.y + 23);
  frame.style.transformOrigin = pin.x + "px " + pin.y + "px";
  return { frame, pin };
}

export function startOpening(
  map: L.Map,
  opening: Opening,
  data: Publication,
  center: L.LatLng,
  layers: L.Polygon[],
) {
  if (opened) return;
  opened = true;
  const { frame, pin } = overview(map, opening, center, data.city);
  const overlay = document.createElement("div");
  overlay.className = "opening";
  const skip = document.createElement("button");
  skip.textContent = "Skip intro";
  const source = document.createElement("small");
  source.textContent = "Natural Earth";
  const [low, high] = range(data.wards, true);
  const values = new Map(data.wards.map((w) => [w.id, temp(w)]));
  const bands: L.Polygon[][] = Array.from({ length: 6 }, () => []);
  for (const layer of layers) {
    const value = values.get(layer.feature?.properties.id);
    const band =
      value == null || high === low
        ? 0
        : Math.round((5 * (value - low)) / (high - low));
    bands[band].push(layer);
  }
  const frames = bands.map((band) => capture(map, band));
  overlay.append(frame, ...frames, source, skip);
  map.getContainer().append(overlay);
  L.DomEvent.disableClickPropagation(overlay);
  const target = map.latLngToContainerPoint(center).subtract(pin);
  frame.animate(
    [
      { transform: "none", opacity: 1, offset: 0.22 },
      {
        transform: "translate(" + target.x + "px," + target.y + "px) scale(14)",
        opacity: 0,
      },
    ],
    { duration: 990, fill: "both", easing: "ease-in-out" },
  );
  frames.forEach((f, i) =>
    f.animate(
      [
        { opacity: 0, transform: "scale(.84)" },
        { opacity: 1, transform: "scale(1)" },
      ],
      { duration: 440, delay: 680 + i * 98, easing: "ease-out", fill: "both" },
    ),
  );
  overlay.animate([{ opacity: 1 }, { opacity: 0 }], {
    delay: 1580,
    duration: 170,
    fill: "forwards",
  });
  const timer = window.setTimeout(finish, 1750);
  function onKey(e: KeyboardEvent) {
    if (e.key === "Escape") finish();
  }
  function finish() {
    window.clearTimeout(timer);
    document.removeEventListener("keydown", onKey);
    overlay.remove();
  }
  skip.onclick = finish;
  document.addEventListener("keydown", onKey);
  return finish;
}
