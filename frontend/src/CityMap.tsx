import { directions, coordinates } from "./locations";
import { wardClip } from "./wardClip";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useReducedMotion } from "./Motion";
import {
  crossfade,
  pulse,
  loadOpening,
  startOpening,
  type Opening,
} from "./mapMotion";
import { Plus, Minus, Scan, Info, History } from "lucide-react";
import { percent, type Publication, type Ward } from "./WardCoverage";
import {
  palette,
  shortDate,
  range,
  reading,
  shade,
  temp,
  vegetation,
  partial,
} from "./wardMetrics";
import type { FeatureCollection } from "geojson";

import type { Drive } from "./driveApi";
import type { Location } from "./WardTools";
type Props = {
  opacity: number;
  community: Location[];
  focus?: Location;
  point?: { lat: number; lng: number };
  drives?: Drive[];
  openDrives: (area: string) => void;
  data: Publication;
  period: string;
  heat: boolean;
  active?: Ward;
  pick: (w: Ward, point?: { lat: number; lng: number }) => void;
  about: () => void;
};
export default function CityMap({
  opacity,
  community,
  focus,
  point,
  drives,
  openDrives,
  data,
  heat,
  active,
  pick,
  about,
  period,
}: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const reset = useRef(() => {});
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState("loading");
  const bounds = range(data.wards, heat);
  const metric = heat ? data.municipality.temperature : data.municipality.ndvi;
  const latest = period === "current";
  const [showAge, setAge] = useState(false);
  const [tileError, setTileError] = useState(false);
  const [failed, setFailed] = useState("");
  const photoKey = data.release + "/" + active?.id;
  const [loaded, setLoaded] = useState("");
  const showPhoto =
    opacity < 1 && !!active && !!data.backdrop && failed !== photoKey;
  const visible = showPhoto && loaded === photoKey;
  const tiles =
    data.base +
    "/layers/" +
    (heat ? "temperature" : "ndvi") +
    "_older/tiles/{z}/{x}/{y}?release=" +
    encodeURIComponent(data.release);
  const first = latest ? metric?.first : data.window?.start;
  const last = latest ? metric?.last : data.window?.end;

  const url = data.base + "/ward-map?version=" + data.boundary_version;
  const reduced = useReducedMotion();
  const [geo, setGeo] = useState<{
    features: FeatureCollection;
    opening?: Opening;
  }>();
  const draw = useRef<((view: View) => void) | null>(null);
  const cityId = data.cityId;
  useEffect(() => {
    const controller = new AbortController();
    const intro = loadOpening(cityId, controller.signal);
    fetch(url, { signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then(async (g) => {
        const opening = await intro;
        if (!controller.signal.aborted) {
          setGeo({ features: g, opening });
          setState("ready");
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setState("error");
      });
    return () => controller.abort();
  }, [url, retry, cityId]);
  useLayoutEffect(() => {
    if (!geo || !el.current) return;
    const scene = createScene(el.current, geo.features, geo.opening, reduced);
    map.current = scene.map;
    reset.current = scene.fit;
    draw.current = scene.draw;
    return () => {
      scene.dispose();
      draw.current = null;
      map.current = null;
    };
  }, [geo, reduced]);
  useLayoutEffect(() => {
    draw.current?.({
      data,
      heat,
      active,
      pick,
      community,
      opacity: visible ? opacity : 1,
    });
  }, [geo, reduced, data, heat, active, pick, opacity, visible, community]);
  useEffect(() => {
    const m = map.current;
    if (!m || !showPhoto || !data.backdrop || !active || !geo) return;
    const f = geo.features.features.find((f) => f.properties?.id === active.id);
    if (!f) return;
    if (f.geometry.type !== "Polygon" && f.geometry.type !== "MultiPolygon")
      return;
    const ward = L.geoJSON(f).getBounds();
    const group = L.layerGroup().addTo(m);
    let pending = 0;
    for (const frame of data.backdrop.frames) {
      const [west, south, east, north] = frame.bounds;
      const bounds = L.latLngBounds([south, west], [north, east]);
      if (bounds.intersects(ward)) {
        pending++;
        const overlay = L.imageOverlay(
          data.base + "/backdrop/" + frame.file + "?release=" + data.release,
          bounds,
          { pane: "tilePane", className: "ward-imagery" },
        )
          .on("load", () => {
            if (m.hasLayer(group) && --pending === 0) setLoaded(photoKey);
          })
          .on("error", () => {
            if (m.hasLayer(group)) setFailed(photoKey);
          })
          .addTo(group);
        const image = overlay.getElement();
        if (image) image.style.clipPath = wardClip(f.geometry, bounds);
      }
    }
    if (!pending) setFailed(photoKey);
    return () => {
      group.clearLayers();
      group.remove();
    };
  }, [
    geo,
    reduced,
    showPhoto,
    active,
    photoKey,
    data.backdrop,
    data.release,
    data.base,
  ]);
  useEffect(() => {
    const m = map.current;
    if (!m || !active) return;
    const group = L.layerGroup().addTo(m);
    for (const p of community.filter(
      (p) => p.area_id === active.id && p.status === "approved" && !p.osm,
    )) {
      const label = "Approved location · " + p.kind;
      const popup = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = label;
      const link = document.createElement("a");
      link.href = directions(p);
      link.target = "_blank";
      link.rel = "noreferrer";
      link.textContent = "Directions ↗";
      popup.append(
        title,
        document.createElement("br"),
        coordinates(p),
        document.createElement("br"),
        link,
      );
      const pin = L.marker([p.lat, p.lon], {
        title: label,
        alt: label,
        zIndexOffset: 2000,
        icon: L.divIcon({
          className: "community-pin",
          html: "<span>✓</span>",
          iconSize: [36, 42],
          iconAnchor: [18, 41],
          popupAnchor: [0, -38],
        }),
      })
        .bindPopup(popup)
        .addTo(group);
      pin.getElement()?.setAttribute("aria-label", label);
    }
    if (point)
      L.circleMarker(point, {
        radius: 6,
        color: "#1d2241",
        fillColor: "white",
        fillOpacity: 1,
        interactive: false,
      }).addTo(group);
    return () => {
      group.remove();
    };
  }, [geo, reduced, active, community, point]);
  useEffect(() => {
    if (focus && focus.area_id === active?.id)
      map.current?.stop().flyTo([focus.lat, focus.lon], 15, {
        animate: !reduced,
        duration: 0.45,
      });
  }, [focus, active, reduced]);

  useEffect(() => {
    const m = map.current;
    if (!m || !showAge || !latest) return;
    const pane = m.getPane("freshness") ?? m.createPane("freshness");
    pane.style.zIndex = "420";
    pane.style.pointerEvents = "none";
    const layer = L.tileLayer(tiles, {
      pane: "freshness",
      maxNativeZoom: 14,
      maxZoom: 18,
      noWrap: true,
      updateWhenIdle: true,
      keepBuffer: 1,
    });
    const error = () => setTileError(true);
    layer.on("tileerror", error).addTo(m);
    return () => {
      layer.off("tileerror", error);
      layer.remove();
    };
  }, [geo, tiles, latest, showAge, reduced]);
  // Drives are public at ward level only. Never infer a planting site.
  const open = useRef(openDrives);
  useLayoutEffect(() => {
    open.current = openDrives;
  }, [openDrives]);
  useEffect(() => {
    const m = map.current;
    if (!m || !geo || !drives?.length) return;
    const names = new Map(data.wards.map((w) => [w.id, w.name]));
    const counts = new Map<string, number>();
    for (const d of drives)
      if (d.approved) counts.set(d.area_id, (counts.get(d.area_id) ?? 0) + 1);
    const markers = L.layerGroup().addTo(m);
    for (const feature of geo.features.features) {
      const id = feature.properties?.id;
      const count = counts.get(id);
      if (!count) continue;
      const label =
        count +
        " approved " +
        (count === 1 ? "drive" : "drives") +
        " in " +
        names.get(id) +
        " (ward location)";
      const badge = document.createElement("span");
      badge.textContent = String(count);
      const marker = L.marker(feature.properties?.anchor, {
        icon: L.divIcon({
          className: "drive-marker",
          html: badge,
          iconSize: [38, 34],
          iconAnchor: [19, -6],
        }),
        title: label,
        autoPanOnFocus: false,
        zIndexOffset: 1000,
      })
        .on("click", () => open.current(id))
        .addTo(markers);
      marker.getElement()?.setAttribute("aria-label", label);
    }
    // Keep the ward anchor fixed. Flip a badge above its anchor when a
    // temperature label below would otherwise lose its click target.
    const container = m.getContainer();
    function avoidLabels() {
      const labels = Array.from(
        container.querySelectorAll(".map-tag"),
        (node) => node.getBoundingClientRect(),
      );
      const icons = Array.from(
        container.querySelectorAll<HTMLElement>(".drive-marker"),
      );
      const offsets = icons.map((icon) => {
        const rect = icon.getBoundingClientRect();
        const y = rect.top - Number(icon.dataset.offset ?? 0);
        const nearby = labels.filter(
          (r) => rect.left < r.right + 3 && rect.right > r.left - 3,
        );
        return (
          [0, -44, 34, -78].find((offset) =>
            nearby.every(
              (r) => y + offset >= r.bottom + 3 || y + offset + 34 <= r.top - 3,
            ),
          ) ?? 0
        );
      });
      icons.forEach((icon, i) => {
        icon.dataset.offset = String(offsets[i]);
        icon.style.translate = "0 " + offsets[i] + "px";
      });
    }
    avoidLabels();
    m.on("moveend", avoidLabels);
    return () => {
      m.off("moveend", avoidLabels);
      markers.remove();
    };
  }, [geo, drives, reduced, data.wards, heat]);
  return (
    <>
      <div
        role="region"
        ref={el}
        className="geo"
        aria-label="Interactive ward map"
      />
      {state !== "ready" && (
        <div
          role="status"
          className={state === "loading" ? "map-state skeleton" : "map-state"}
        >
          {state === "loading" ? (
            "Loading boundaries…"
          ) : (
            <button
              onClick={() => {
                setState("loading");
                setRetry(retry + 1);
              }}
            >
              Map unavailable · Try again
            </button>
          )}
        </div>
      )}
      {latest && showAge && (
        <div className="age-key" role="status">
          {tileError
            ? "Older pixels unavailable. Toggle to retry."
            : "Stripes · over 90 days old"}
        </div>
      )}
      <div className="zoom">
        <button aria-label="Zoom in" onClick={() => map.current?.zoomIn()}>
          <Plus />
        </button>
        <button aria-label="Zoom out" onClick={() => map.current?.zoomOut()}>
          <Minus />
        </button>
        <button aria-label="Fit city" onClick={() => reset.current()}>
          <Scan />
        </button>
        {latest && (
          <button
            aria-pressed={showAge}
            aria-label="Show older pixels"
            title="Show older pixels"
            onClick={() => {
              setTileError(false);
              setAge(!showAge);
            }}
          >
            <History />
          </button>
        )}
      </div>
      <button
        className={showPhoto ? "legend with-photo" : "legend"}
        onClick={about}
      >
        {showPhoto && data.backdrop && (
          <span className="dates satellite-credit">
            <b>Sentinel-2 · 10 m</b>
            <span>{data.backdrop.credit}</span>
            <span>
              {data.backdrop.start} – {data.backdrop.end}
            </span>
          </span>
        )}
        {!showPhoto && failed === photoKey && (
          <small>Imagery unavailable · showing ward colours</small>
        )}
        {(!showPhoto || opacity > 0) && (
          <span className="scale-block">
            <span>
              {heat ? "Ground surface temperature" : "Vegetation index (NDVI)"}{" "}
              <Info size={15} />
            </span>
            <i
              style={{
                background:
                  "linear-gradient(90deg," + palette(heat).join(",") + ")",
              }}
            />
            <small>
              <span>
                {bounds[0].toFixed(heat ? 1 : 2)}
                {heat ? "°C" : ""}
              </span>
              {heat && (
                <span className="outline-key">Hottest 10% outlined</span>
              )}
              <span>
                {bounds[1].toFixed(heat ? 1 : 2)}
                {heat ? "°C" : ""}
              </span>
            </small>
          </span>
        )}
        <span className="dates">
          {first && last && (
            <span>
              {latest ? "Observed" : "Season"} {shortDate(first)} –{" "}
              {shortDate(last)}
            </span>
          )}
          <span>
            Updated {shortDate(data.last_updated)} ·{" "}
            {percent(metric?.coverage ?? null)} coverage
          </span>
        </span>
      </button>
    </>
  );
}

type View = Pick<
  Props,
  "community" | "opacity" | "data" | "heat" | "active" | "pick"
>;

// A single Leaflet instance owns the projected geometry throughout playback.
function createScene(
  el: HTMLDivElement,
  geo: FeatureCollection,
  opening: Opening | undefined,
  reduced: boolean,
) {
  const m = L.map(el, {
    zoomControl: false,
    attributionControl: false,
    zoomSnap: 0.05,
    zoomDelta: 0.5,
    minZoom: 1,
    maxZoom: 18,
    scrollWheelZoom: true,
    zoomAnimation: !reduced,
  });
  let current: View;
  let wards = new Map<string, Ward>();
  const paths = new Map<string, L.Polygon>();
  const pins = L.layerGroup().addTo(m);
  const group = L.geoJSON(geo, {
    onEachFeature(feature, layer) {
      const id = feature.properties.id;
      const polygon = layer as L.Polygon;
      paths.set(id, polygon);
      polygon.on("click", (event) => {
        const ward = wards.get(id);
        if (ward) current.pick(ward, event.latlng);
      });
    },
  }).addTo(m);
  const all = group.getBounds();
  const bottom = () =>
    el.parentElement?.querySelector(".timeline")
      ? current?.active
        ? 211
        : 188
      : 120;
  let baseZoom = 1;
  function padding(): L.FitBoundsOptions {
    const small = m.getSize().x < 600;
    return {
      paddingTopLeft: [
        small ? 6 : 38,
        matchMedia("(max-width:800px)").matches ? 58 : 82,
      ],
      paddingBottomRight: [small ? 10 : 60, bottom()],
    };
  }
  function fit() {
    m.setMinZoom(1);
    m.fitBounds(all, { ...padding(), animate: false });
    baseZoom = m.getZoom();
    m.setMinZoom(baseZoom - 1);
  }
  fit();
  paths.forEach((path, id) => path.getElement()?.setAttribute("data-ward", id));
  let outlined: L.Polygon[] = [];
  let glow: HTMLCanvasElement | undefined;
  let fade: HTMLCanvasElement | undefined;
  let skip: (() => void) | undefined;
  function clearEffects() {
    glow?.remove();
    fade?.remove();
    skip?.();
    skip = undefined;
  }
  function refresh() {
    if (!current) return;
    glow?.remove();
    if (!reduced && outlined.length) glow = pulse(m, outlined);
    const { heat, active } = current;
    const anchors: { ward: Ward; pos: L.LatLng }[] = [];
    for (const [id, polygon] of paths) {
      if (active && id !== active.id) continue;
      const ward = wards.get(id);
      if (ward)
        anchors.push({
          ward,
          pos: L.latLng(polygon.feature?.properties.anchor),
        });
    }
    if (!anchors.length) return;
    const lowerEdge = bottom();
    const getter = heat ? temp : vegetation;
    anchors.sort(
      (a, b) => (getter(b.ward) ?? -Infinity) - (getter(a.ward) ?? -Infinity),
    );

    pins.clearLayers();
    const size = m.getSize();
    const boxes: L.Point[] = [];
    const primary = active ?? anchors[0]?.ward;
    const candidates = active
      ? anchors.filter((a) => a.ward.id === active.id)
      : anchors.flatMap((a, i) => [a, anchors[anchors.length - 1 - i]]);
    for (const { ward, pos } of candidates) {
      const point = m.latLngToContainerPoint(pos);
      const main = ward.id === primary.id;
      if (
        point.x < 72 ||
        point.x > size.x - 72 ||
        point.y < 110 ||
        point.y > size.y - lowerEdge + 10
      )
        continue;
      if (
        boxes.some(
          (p) => Math.abs(p.x - point.x) < 155 && Math.abs(p.y - point.y) < 105,
        )
      )
        continue;
      if (!main && ward.name.length > 16) continue;
      boxes.push(point);
      const label = document.createElement("div");
      label.className = "map-tag" + (main ? " featured" : "");
      if (
        active &&
        current.community.some((p) => {
          if (p.area_id !== active.id) return false;
          const pin = m.latLngToContainerPoint([p.lat, p.lon]);
          return (
            Math.abs(pin.x - point.x) < 95 && Math.abs(pin.y - point.y) < 50
          );
        })
      )
        label.classList.add("above-pin");
      label.textContent = ward.name;
      const b = document.createElement("b");
      b.textContent = reading(ward, heat);
      label.append(b);
      L.marker(pos, {
        icon: L.divIcon({
          html: label,
          className: "label-anchor",
          iconSize: [0, 0],
        }),
        title: ward.name,
        alt: ward.name,
        autoPanOnFocus: false,
      })
        .on("click", () => current.pick(ward))
        .addTo(pins);
      if (boxes.length >= (size.x < 600 ? 2 : 5)) break;
    }
  }
  function draw(next: View) {
    const before = current;
    const { data, heat, active } = next;
    const changed = before && (before.data !== data || before.heat !== heat);
    const moved = before?.active?.id !== active?.id;
    clearEffects();
    if (changed && !moved && !reduced && before.opacity === next.opacity) {
      fade = crossfade(m, [...paths.values()]);
    }
    current = next;
    function stroke(id: string, hotspot: boolean) {
      const chosen = active?.id === id;
      return {
        fillOpacity: chosen ? next.opacity : 1,
        color:
          chosen && next.opacity < 1
            ? "#ffed66"
            : hotspot
              ? "#211730"
              : chosen
                ? "#1256d2"
                : "#ffffff",
        weight: chosen ? 3.5 : hotspot ? 2 : 0.9,
      };
    }
    if (before && !changed) {
      // Update only the outgoing and incoming wards when the metric is unchanged.
      for (const ward of [before.active, active]) {
        const path = ward && paths.get(ward.id);
        if (ward && path)
          path.setStyle(stroke(ward.id, outlined.includes(path)));
      }
    } else {
      wards = new Map(data.wards.map((w) => [w.id, w]));
      const limits = range(data.wards, heat);
      const hotspots = new Set(data.hotspotIds);
      outlined = [];
      for (const [id, path] of paths) {
        const w = wards.get(id);
        if (!w) continue;
        const hotspot = heat && hotspots.has(id);
        if (hotspot) outlined.push(path);
        path.setStyle({
          ...stroke(id, hotspot),
          opacity: 1,
          fillColor: shade(w, heat, limits),
          dashArray: partial(w) ? "3 3" : "",
        });
        const tip = document.createElement("strong");
        tip.textContent =
          w.name +
          " · " +
          reading(w, heat) +
          (hotspot ? " · hotspot" : "") +
          (partial(w) ? " · partial data" : "");
        if (path.getTooltip()) path.setTooltipContent(tip);
        else path.bindTooltip(tip, { sticky: true, direction: "top" });
      }
    }
    if (!before || changed || before.active)
      outlined.forEach((path) => path.bringToFront());
    const focus = active && paths.get(active.id);
    focus?.bringToFront();
    if (moved) {
      const options = {
        ...padding(),
        maxZoom: active ? 15 : baseZoom + 2.4,
        animate: !reduced && !!before,
        duration: 0.62,
      };
      pins.clearLayers();
      m.stop().flyToBounds(focus?.getBounds() ?? all, options);
    } else {
      refresh();
    }
    if (!before && !active && opening && !reduced) {
      skip = startOpening(m, opening, data, all.getCenter(), [
        ...paths.values(),
      ]);
    }
  }
  m.on("zoomstart", () => el.classList.add("zooming"));
  m.on("zoomend", () => el.classList.remove("zooming"));
  m.on("movestart", clearEffects);
  m.on("moveend", refresh);
  let lastSize = m.getSize();
  const observer = new ResizeObserver(() => {
    const size = L.point(el.clientWidth, el.clientHeight);
    if (lastSize.equals(size)) return;
    lastSize = size;
    clearEffects();
    m.invalidateSize();
    if (!current?.active) fit();
  });
  observer.observe(el);
  return {
    map: m,
    draw,
    fit,
    dispose() {
      observer.disconnect();
      clearEffects();
      m.remove();
    },
  };
}
