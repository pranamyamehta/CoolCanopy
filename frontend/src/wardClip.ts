import L from "leaflet";
import type { Polygon, MultiPolygon } from "geojson";

// Image overlays scale with the map. Work in the frame's Web Mercator
// coordinates so the mask stays attached at every fractional zoom.
export function wardClip(
  geometry: Polygon | MultiPolygon,
  frame: L.LatLngBounds,
) {
  const project = (p: L.LatLng) => L.CRS.EPSG3857.project(p);
  const top = project(frame.getNorthWest()),
    bottom = project(frame.getSouthEast());
  const rings =
    geometry.type === "Polygon"
      ? geometry.coordinates
      : geometry.coordinates.flat();
  const result: string[] = [];
  for (const ring of rings) {
    if (ring.length < 4) continue;
    const vertices = ring.map(([lon, lat]) => {
      const p = project(L.latLng(lat, lon));
      return (
        (((p.x - top.x) * 100) / (bottom.x - top.x)).toFixed(6) +
        "% " +
        (((p.y - top.y) * 100) / (bottom.y - top.y)).toFixed(6) +
        "%"
      );
    });
    // GeoJSON rings are closed. Double back along each connecting edge
    // so even-odd fill preserves holes and separate islands.
    result.push(...vertices, result[0] ?? vertices[0]);
  }
  return result.length
    ? "polygon(evenodd, " + result.join(",") + ")"
    : "inset(100%)";
}
