import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Plus, Minus, Scan, Info } from "lucide-react";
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

type Props = {
  data: Publication;
  period: string;
  heat: boolean;
  active?: Ward;
  pick: (w: Ward) => void;
  about: () => void;
};
export default function CityMap({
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
  const first = latest ? metric?.first : data.window?.start;
  const last = latest ? metric?.last : data.window?.end;

  const url = data.base + "/ward-map?version=" + data.boundary_version;
  const [geo, setGeo] = useState<FeatureCollection>();
  useEffect(() => {
    const controller = new AbortController();
    fetch(url, { signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then((g) => {
        if (!controller.signal.aborted) {
          setGeo(g);
          setState("ready");
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setState("error");
      });
    return () => controller.abort();
  }, [url, retry]);
  useEffect(() => {
    if (!geo || !el.current) return;
    const m = L.map(el.current, {
      zoomControl: false,
      attributionControl: false,
      zoomSnap: 0.05,
      zoomDelta: 0.5,
      minZoom: 1,
      maxZoom: 18,
      scrollWheelZoom: true,
      zoomAnimation: !matchMedia("(prefers-reduced-motion: reduce)").matches,
    });
    map.current = m;
    const lookup = new Map(data.wards.map((w) => [w.id, w]));
    const limits = range(data.wards, heat);
    const anchors: { ward: Ward; pos: L.LatLng }[] = [];
    const hotspots = new Set(data.hotspotIds);
    const outlined: L.Polygon[] = [];
    let focus: L.Polygon | undefined;
    const group = L.geoJSON(geo, {
      onEachFeature: (feature, path) => {
        const w = lookup.get(feature.properties.id);
        if (!w) return;
        const p = path as L.Polygon;
        const chosen = active?.id === w.id;
        const hotspot = heat && hotspots.has(w.id);
        if (hotspot) outlined.push(p);
        const style = {
          color: hotspot ? "#211730" : chosen ? "#1256d2" : "#ffffff",
          weight: chosen ? 3.5 : hotspot ? 2 : 0.9,
          opacity: 1,
          fillColor: shade(w, heat, limits),
          fillOpacity: 1,
          dashArray: partial(w) ? "3 3" : "",
        };
        p.setStyle(style);
        if (chosen) focus = p;
        const tip = document.createElement("strong");
        tip.textContent =
          w.name +
          " · " +
          reading(w, heat) +
          (hotspot ? " · hotspot" : "") +
          (partial(w) ? " · partial data" : "");
        p.bindTooltip(tip, { sticky: true, direction: "top" });
        p.on("mouseover", () =>
          p.setStyle({ weight: 2.5, color: hotspot ? "#211730" : "#1256d2" }),
        )
          .on("mouseout", () => p.setStyle(style))
          .on("click", () => pick(w));
        anchors.push({ ward: w, pos: L.latLng(feature.properties.anchor) });
      },
    }).addTo(m);
    const all = group.getBounds();
    if (!all.isValid()) {
      m.remove();
      return;
    }
    const fit = () => {
      const small = m.getSize().x < 600;
      m.setMinZoom(1);
      m.fitBounds(all, {
        paddingTopLeft: [
          small ? 6 : 38,
          window.matchMedia("(max-width:800px)").matches ? 58 : 82,
        ],
        paddingBottomRight: [small ? 10 : 60, small ? 174 : 179],
        animate: false,
      });
      m.setMinZoom(m.getZoom() - 1);
    };
    reset.current = fit;
    fit();
    // Keep neighbouring fills from painting over hotspot edges.
    outlined.forEach((p) => p.bringToFront());
    group.eachLayer((layer) => {
      const polygon = layer as L.Polygon;
      polygon
        .getElement()
        ?.setAttribute("data-ward", polygon.feature?.properties.id);
    });
    if (focus) {
      focus.bringToFront();
      m.fitBounds(focus.getBounds(), {
        padding: [65, 95],
        maxZoom: m.getZoom() + 2.4,
        animate: false,
      });
    }
    const pins = L.layerGroup().addTo(m);
    const getter = heat ? temp : vegetation;
    anchors.sort(
      (a, b) => (getter(b.ward) ?? -Infinity) - (getter(a.ward) ?? -Infinity),
    );
    const labels = () => {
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
          point.y > size.y - 165
        )
          continue;
        if (
          boxes.some(
            (p) =>
              Math.abs(p.x - point.x) < 155 && Math.abs(p.y - point.y) < 105,
          )
        )
          continue;
        if (!main && ward.name.length > 16) continue;
        boxes.push(point);
        const label = document.createElement("div");
        label.className = "map-tag" + (main ? " featured" : "");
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
          .on("click", () => pick(ward))
          .addTo(pins);
        if (boxes.length >= (size.x < 600 ? 2 : 5)) break;
      }
    };
    labels();
    m.on("moveend", labels);
    const observer = new ResizeObserver(() => {
      m.invalidateSize();
      if (!active) fit();
    });
    observer.observe(el.current);
    return () => {
      observer.disconnect();
      m.remove();
      map.current = null;
    };
  }, [geo, data, heat, active, pick]);
  return (
    <>
      <div ref={el} className="geo" aria-label="Interactive ward map" />
      {state !== "ready" && (
        <div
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
      </div>
      <button className="legend" onClick={about}>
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
            {heat && <span className="outline-key">Hottest 10% outlined</span>}
            <span>
              {bounds[1].toFixed(heat ? 1 : 2)}
              {heat ? "°C" : ""}
            </span>
          </small>
        </span>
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
