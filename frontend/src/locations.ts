export type DriveSpot = { id: string; lat: number; lon: number };
export const coordinates = (s: Pick<DriveSpot, "lat" | "lon">) =>
  s.lat.toFixed(6) + ", " + s.lon.toFixed(6);
export const directions = (s: Pick<DriveSpot, "lat" | "lon">) =>
  "https://www.google.com/maps/dir/?api=1&destination=" + s.lat + "," + s.lon;
