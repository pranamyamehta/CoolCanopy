import { ExternalLink, MapPin, Sprout } from "lucide-react";
import type { Publication, Ward } from "./WardCoverage";
import { shortDate } from "./wardMetrics";
import { Button } from "./components/ui/button";

export type Spot = {
  sample_m?: number;
  id: string;
  lat: number;
  lon: number;
  temperature: number;
  ndvi: number;
  temperature_date: string;
  ndvi_date: string;
};
export type DriveSpot = Pick<Spot, "id" | "lat" | "lon"> & {
  release: string;
  community?: boolean;
};
export const coordinates = (s: Pick<Spot, "lat" | "lon">) =>
  s.lat.toFixed(6) + ", " + s.lon.toFixed(6);
export const directions = (s: Pick<Spot, "lat" | "lon">) =>
  "https://www.google.com/maps/dir/?api=1&destination=" + s.lat + "," + s.lon;

export function SurveySpots({
  ward,
  data,
  selected,
  choose,
  start,
  latest,
}: {
  ward: Ward;
  data: Publication;
  selected?: Spot;
  choose: (s: Spot) => void;
  start: (s: DriveSpot) => void;
  latest: () => void;
}) {
  const items = ward.candidates;
  return (
    <section className="survey-spots" aria-labelledby="survey-title">
      <h2 id="survey-title">
        <MapPin size={19} />
        Potential planting sites
      </h2>
      {data.period !== "current" ? (
        <button onClick={latest}>Switch to Latest to see spots</button>
      ) : !items || !data.screening ? (
        <p>No screening data for this ward yet.</p>
      ) : !items.length ? (
        <p>No spots passed the satellite checks in this ward.</p>
      ) : (
        <>
          <p>
            <strong>Field verification required.</strong> Check ownership,
            permission, roads, utilities, soil, existing trees and habitat
            before planting.
          </p>
          <p>Spot 1 is the first place to check.</p>
          <div className="spot-options">
            {items.map((spot, i) => (
              <button
                key={spot.id}
                aria-pressed={spot.id === selected?.id}
                onClick={() => choose(spot)}
              >
                Spot {i + 1}
              </button>
            ))}
          </div>
          {selected && (
            <div aria-live="polite">
              <p>
                <strong>{coordinates(selected)}</strong>
                <br />
                {selected.sample_m ?? 30} m sample{" "}
                {(selected.sample_m ?? 30) < 30 &&
                  "· Experimental · smaller area, higher uncertainty"}
              </p>
              <p>
                Ground surface temperature · {selected.temperature.toFixed(1)}°C
                · {shortDate(selected.temperature_date)}
              </p>
              <p>
                NDVI · {selected.ndvi.toFixed(2)} ·{" "}
                {shortDate(selected.ndvi_date)}
              </p>
              <a href={directions(selected)} target="_blank" rel="noreferrer">
                Directions in Google Maps <ExternalLink size={14} />
              </a>
              <Button
                onClick={() =>
                  start({
                    id: selected.id,
                    lat: selected.lat,
                    lon: selected.lon,
                    release: data.release,
                  })
                }
              >
                <Sprout size={16} />
                Register at this spot
              </Button>
            </div>
          )}
          <details>
            <summary>Why these spots?</summary>
            <p>
              Satellite images suggest grass outside mapped buildings. We check
              30 m patches first, then 20 m and 10 m samples. Landsat readings
              describe the surrounding pixel. Hotter ground and less greenery
              (lower NDVI) count equally. Pins mark the centre of each patch for
              inspection. Access and planting space are unknown.
            </p>
            <p>
              Screened {shortDate(data.screening.start)} –{" "}
              {shortDate(data.screening.end)}. Buildings mapped in 2023.
            </p>
            {data.screening.sources.map((s) => (
              <p key={s.url}>
                <a href={s.url}>
                  {s.collection} · {s.licence}
                </a>{" "}
                {s.credit}
              </p>
            ))}
          </details>
        </>
      )}
    </section>
  );
}
