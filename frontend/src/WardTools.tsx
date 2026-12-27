import { useEffect, useState, type FormEvent } from "react";
import { CloudSun, Satellite, MapPin, TreeDeciduous, Map } from "lucide-react";
import { request, type Session } from "./driveApi";
import type { Publication, Ward } from "./WardCoverage";
import { directions, type DriveSpot } from "./locations";
import "./field.css";

export type Location = {
  id: string;
  area_id: string;
  lat: number;
  lon: number;
  kind: string;
  status: string;
  osm?: boolean;
  notes?: string;
  ownership?: string;
  water?: string;
  area_m2?: number;
};
type Guide = {
  lat: number;
  lon: number;
  bounds: number[];
  geometry: { type: string; coordinates: number[][][] | number[][][][] };
  species: {
    name: string;
    scientific: string;
    site: string;
    size: string;
    source: string;
    fruit?: boolean;
  }[];
};
type Forecast = {
  current: {
    time: string;
    temperature_2m: number;
    relative_humidity_2m: number;
    wind_speed_10m: number;
  };
  daily: {
    time: string[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
    precipitation_probability_max: number[];
  };
};
const scrollMap = () =>
  document.querySelector(".map-wrap")?.scrollIntoView({ block: "center" });
function Weather({ guide }: { guide: Guide }) {
  const [result, set] = useState<Forecast>();
  const [state, status] = useState("");
  async function load() {
    status("Loading weather…");
    try {
      const params = new URLSearchParams({
        latitude: guide.lat.toFixed(3),
        longitude: guide.lon.toFixed(3),
        timezone: "auto",
        current: "temperature_2m,relative_humidity_2m,wind_speed_10m",
        daily:
          "temperature_2m_min,temperature_2m_max,precipitation_probability_max",
        forecast_days: "7",
      });
      const response = await request<Forecast>(
        "https://api.open-meteo.com/v1/forecast?" + params,
        undefined,
        { signal: AbortSignal.timeout(12000) },
      );
      if (
        !Number.isFinite(response.current.temperature_2m) ||
        response.daily.time.length !== 7 ||
        !response.daily.temperature_2m_min ||
        !response.daily.temperature_2m_max ||
        !response.daily.precipitation_probability_max
      )
        throw Error();
      set(response);
      status("");
    } catch {
      status("Weather unavailable. Try again later.");
    }
  }
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open && !result && !state) void load();
      }}
    >
      <summary>
        <CloudSun /> Air temperature & forecast
      </summary>
      {state && <p role="status">{state}</p>}
      {result && (
        <>
          <strong>Air · {result.current.temperature_2m}°C</strong>
          <p>
            {result.current.time.replace("T", " ")} local · Humidity{" "}
            {result.current.relative_humidity_2m ?? "—"}% · Wind{" "}
            {result.current.wind_speed_10m ?? "—"} km/h
          </p>
          <table>
            <thead>
              <tr>
                <th>Day</th>
                <th>Low / high °C</th>
                <th>Rain</th>
              </tr>
            </thead>
            <tbody>
              {result.daily.time.map((day, i) => (
                <tr key={day}>
                  <td>{day.slice(5)}</td>
                  <td>
                    {result.daily.temperature_2m_min[i] ?? "—"} /{" "}
                    {result.daily.temperature_2m_max[i] ?? "—"}
                  </td>
                  <td>
                    {result.daily.precipitation_probability_max[i] ?? "—"}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            Check local rain and heat warnings before planting. Plan watering
            for dry days.
          </p>
        </>
      )}
      <p>
        Modelled air at 2 m for one ward point. The map measures ground surface
        temperature on separate dates.
      </p>
      <a href="https://open-meteo.com/">Weather by Open-Meteo · CC BY 4.0</a>{" "}
      <button
        type="button"
        disabled={state.startsWith("Loading")}
        onClick={load}
      >
        Refresh
      </button>
    </details>
  );
}
function Species({ guide }: { guide: Guide }) {
  const [answers, set] = useState<Record<string, string>>({});
  const questions = [
    "Large open park or campus",
    "Full sun",
    "Well-drained soil",
    "Water through establishment",
    "Clear of buildings, pipes and wires",
    "Room for mature roots and crown",
    "Fallen fruit acceptable",
  ];
  const ready = questions.every((q) => answers[q]);
  const safe = questions.slice(0, 6).every((q) => answers[q] === "Yes");
  return (
    <details>
      <summary>
        <TreeDeciduous /> Which tree could fit?
      </summary>
      {guide.species.length === 0 ? (
        <p>No local guide yet.</p>
      ) : (
        <>
          {questions.map((q) => (
            <label key={q}>
              {q}
              <select
                onChange={(e) => set({ ...answers, [q]: e.target.value })}
              >
                <option value="">Choose</option>
                <option>Yes</option>
                <option>No</option>
                <option>Unsure</option>
              </select>
            </label>
          ))}
          {ready &&
            (safe ? (
              <>
                {guide.species
                  .filter((s) => !s.fruit || answers[questions[6]] === "Yes")
                  .map((s) => (
                    <article key={s.name}>
                      <strong>
                        {s.name} · <i>{s.scientific}</i>
                      </strong>
                      <p>
                        {s.site} {s.size}.
                      </p>
                      <a href={s.source}>World Agroforestry profile ↗</a>
                    </article>
                  ))}
                <p>
                  Discuss with a local forester. Confirm native suitability,
                  spacing and permissions. Plant at the start of local rains,
                  mulch and monitor soil moisture.
                </p>
              </>
            ) : (
              <p>
                These large trees need more checks. Ask a local forester about
                smaller species or other ways to provide shade.
              </p>
            ))}
        </>
      )}
    </details>
  );
}

function contains(g: Guide, x: number, y: number) {
  const polygons = (
    g.geometry.type === "Polygon"
      ? [g.geometry.coordinates]
      : g.geometry.coordinates
  ) as number[][][][];
  return polygons.some((poly) =>
    poly.reduce((inside, ring) => {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [a, b] = ring[i],
          [c, d] = ring[j];
        if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a)
          inside = !inside;
      }
      return inside;
    }, false),
  );
}
export function WardView({
  data,
  heat,
  opacity,
  setOpacity,
}: {
  data: Publication;
  heat: boolean;
  opacity: number;
  setOpacity: (n: number) => void;
}) {
  return (
    <div className="field-tools ward-view">
      {data.backdrop ? (
        <>
          <div className="view-buttons">
            {[
              ["Ward", 1],
              ["Satellite", 0],
              ["Hybrid", 0.45],
            ].map(([title, value]) => (
              <button
                key={title}
                aria-pressed={
                  title === "Hybrid"
                    ? opacity > 0 && opacity < 1
                    : opacity === value
                }
                onClick={() => {
                  setOpacity(Number(value));
                  scrollMap();
                }}
              >
                {title === "Satellite" && <Satellite size={16} />}
                {title}
              </button>
            ))}
          </div>
          {opacity > 0 && opacity < 1 && (
            <label>
              {heat ? "Heat" : "Green cover"} opacity ·{" "}
              {Math.round(opacity * 100)}%
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(opacity * 100)}
                onChange={(e) => setOpacity(+e.target.value / 100)}
              />
            </label>
          )}
          {data.period !== "current" && (
            <small>Background shows recent imagery.</small>
          )}
        </>
      ) : (
        <p>Satellite background unavailable in this release.</p>
      )}
    </div>
  );
}

export function ApprovedLocations({
  approved,
  focus,
  start,
}: {
  approved: Location[];
  focus: (p: Location) => void;
  start: (p: DriveSpot) => void;
}) {
  if (!approved.length) return null;
  return (
    <section className="field-tools">
      <details className="approved-places" open={approved.length < 3}>
        <summary>Approved locations · {approved.length}</summary>
        {approved.map((p) => (
          <article key={p.id}>
            <button
              onClick={() => {
                focus({ ...p });
                scrollMap();
              }}
            >
              <MapPin size={16} />
              {p.kind} · Show on map
            </button>
            <a href={directions(p)} target="_blank" rel="noreferrer">
              Directions ↗
            </a>
            <button onClick={() => start({ id: p.id, lat: p.lat, lon: p.lon })}>
              Register at this location
            </button>
          </article>
        ))}
      </details>
    </section>
  );
}
export function WardTools({
  data,
  ward,
  session,
  signIn,
  point,
  children,
  publish,
}: {
  data: Publication;
  ward: Ward;
  session?: Session | null;
  signIn?: () => void;
  point?: { lat: number; lng: number };
  children?: React.ReactNode;
  publish: (a: Location[]) => void;
}) {
  const [guide, setGuide] = useState<Guide | null>();

  const [locations, set] = useState<Location[]>([]);
  const [message, say] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const [mapNote, note] = useState("");
  const base = data.base,
    id = ward.id;
  useEffect(() => {
    const ctrl = new AbortController();
    request<Guide>(base + "/field-guide/" + encodeURIComponent(id), undefined, {
      signal: ctrl.signal,
    })
      .then(setGuide)
      .catch(() => {
        if (!ctrl.signal.aborted) setGuide(null);
      });
    let version = 0;
    async function refresh() {
      const current = ++version;
      try {
        const rows = await request<Location[]>(
          base + "/suggestions?area_id=" + encodeURIComponent(id),
          undefined,
          { signal: ctrl.signal },
        );
        if (ctrl.signal.aborted || current !== version) return;
        const approved = rows.filter(
          (p) => p.area_id === id && p.status === "approved",
        );
        set((prev) => {
          // Approved locations are immutable. Keep open map popups on refresh.
          const existing = prev.filter((p) => !p.osm);
          if (
            existing.length === approved.length &&
            approved.every((p, i) => p.id === existing[i].id)
          )
            return prev;
          return [...approved, ...prev.filter((p) => p.osm)];
        });
        setUnavailable(false);
      } catch {
        if (!ctrl.signal.aborted && current === version) setUnavailable(true);
      }
    }
    void refresh();
    const update = () => {
      if (!document.hidden) void refresh();
    };
    window.addEventListener("focus", update);
    const timer = window.setInterval(update, 60000);
    return () => {
      ctrl.abort();
      window.removeEventListener("focus", update);
      clearInterval(timer);
    };
  }, [base, id]);

  useEffect(
    () => publish(locations.filter((p) => !p.osm && p.status === "approved")),
    [locations, publish],
  );
  async function parks() {
    if (!guide) return;
    const [w, s, e, n] = guide.bounds;
    note("Loading mapped spaces…");
    try {
      const query =
        '[out:json][timeout:12];way["leisure"="park"]["access"!~"private|no"](' +
        [s, w, n, e].join(",") +
        ");out center 100;";
      const res = await request<{
        elements: {
          id: number;
          center?: { lat: number; lon: number };
          tags?: { name?: string };
        }[];
        remark?: string;
      }>(
        "https://overpass-api.de/api/interpreter?data=" +
          encodeURIComponent(query),
        undefined,
        { signal: AbortSignal.timeout(18000) },
      );
      if (res.remark) throw Error();
      const found = res.elements.flatMap((p) =>
        p.center && contains(guide, p.center.lon, p.center.lat)
          ? [
              {
                ...p.center,
                id: String(p.id),
                area_id: id,
                kind: p.tags?.name || "Mapped park",
                status: "mapped",
                osm: true,
              },
            ]
          : [],
      );
      set((prev) => [...prev.filter((p) => !p.osm), ...found]);
      note(
        found.length
          ? "Park map centres only. Check the actual boundary and permission."
          : "No park centres returned here.",
      );
    } catch {
      note("Park search unavailable. Try again later.");
    }
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!session) return;
    const form = e.currentTarget,
      { latitude, longitude, ...fields } = Object.fromEntries(
        new FormData(form),
      );
    say("Submitting…");
    try {
      await request(base + "/suggestions", session.token, {
        method: "POST",
        body: JSON.stringify({
          ...fields,
          area_m2: fields.area_m2 || null,
          area_id: id,
          lat: Number(latitude),
          lon: Number(longitude),
          consent: fields.consent === "on",
        }),
      });
      form.reset();
      say("Sent for inspection. Track it or add a private photo in My drives.");
    } catch (err) {
      say((err as Error).message);
    }
  }
  return (
    <section className="field-tools">
      <details>
        <summary>
          <MapPin /> Suggest a location
        </summary>
        {!session ? (
          <button onClick={signIn}>Sign in with Google</button>
        ) : (
          <form onSubmit={submit}>
            <p>
              Tap inside this ward to move the pin or enter coordinates. Only
              suggest places safe to share publicly.
            </p>
            <label>
              Latitude
              <input
                type="number"
                step="any"
                required
                name="latitude"
                key={"a" + point?.lat}
                defaultValue={point?.lat}
              />
            </label>
            <label>
              Longitude
              <input
                type="number"
                step="any"
                required
                name="longitude"
                key={"b" + point?.lng}
                defaultValue={point?.lng}
              />
            </label>
            <label>
              Land type
              <select name="kind">
                <option>Park</option>
                <option>Campus</option>
                <option>Roadside</option>
                <option>Other</option>
              </select>
            </label>
            <label>
              Ownership
              <select name="ownership">
                <option>Unknown</option>
                <option>Public</option>
                <option>Private</option>
              </select>
            </label>
            <label>
              Water available
              <select name="water">
                <option>Unknown</option>
                <option>Yes</option>
                <option>No</option>
              </select>
            </label>
            <label>
              Estimated area (m², optional)
              <input type="number" min="1" name="area_m2" />
            </label>
            <label>
              Access and permission notes
              <input name="notes" maxLength={300} />
            </label>
            <label>
              <input type="checkbox" name="consent" required /> Publish the pin
              after review. No personal information.
            </label>
            <button disabled={message === "Submitting…"}>
              Send for inspection
            </button>
          </form>
        )}
      </details>
      {unavailable && (
        <p role="status">Unable to refresh approved locations.</p>
      )}
      {message && <p role="status">{message}</p>}
      {children}
      <h3>More about this ward</h3>
      {guide ? (
        <>
          <Weather guide={guide} />
          <Species guide={guide} />
        </>
      ) : guide === null ? (
        <p>Local guide unavailable</p>
      ) : null}
      <details>
        <summary>
          <Map /> Nearby parks
        </summary>
        <button
          disabled={!guide || mapNote.startsWith("Loading")}
          onClick={parks}
        >
          Find nearby park centres
        </button>
        <p>
          {mapNote}{" "}
          <a href="https://www.openstreetmap.org/copyright">
            © OpenStreetMap contributors · ODbL
          </a>
        </p>
        {locations
          .filter((p) => p.osm)
          .map((p) => (
            <article key={p.id}>
              <a
                href={"https://www.openstreetmap.org/way/" + p.id}
                target="_blank"
                rel="noreferrer"
              >
                {p.kind} ↗
              </a>
            </article>
          ))}
      </details>
    </section>
  );
}
