import { WardTools, type Location } from "./WardTools";
import type { Session } from "./driveApi";
import { SurveySpots, type DriveSpot, type Spot } from "./SurveySpots";
import { PixelReading } from "./PixelReading";
import { useList, type Drive, statuses } from "./driveApi";
import { Count, Timeline } from "./Motion";
import { useState, useEffect, useCallback } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  ChevronDown,
  Flame,
  Leaf,
  Search,
  MapPin,
  Sprout,
  CalendarDays,
  Thermometer,
  Info,
} from "lucide-react";
import { Button } from "./components/ui/button";
import CityMap from "./CityMap";
import type { Publication, Ward } from "./WardCoverage";
import { WardCards } from "./WardCards";
import { reading, vegetation, matches, partial } from "./wardMetrics";

function SearchBox({
  data,
  pick,
}: {
  data: Publication;
  pick: (w: Ward) => void;
}) {
  const [q, setQ] = useState("");
  const [open, toggle] = useState(false);
  const list = data.wards
    .filter((w) => matches(w, q))
    .sort((a, b) => {
      const term = q.trim().toLowerCase();
      const exact = (w: Ward) =>
        Number(
          [w.id, w.name, w.ward_no, ...(w.aliases ?? [])].some(
            (value) => value != null && String(value).toLowerCase() === term,
          ),
        );
      return exact(b) - exact(a) || a.name.localeCompare(b.name);
    });
  function select(w: Ward) {
    pick(w);
    toggle(false);
    setQ("");
  }
  return (
    <div
      className="lookup"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) toggle(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.currentTarget.querySelector("input")?.focus();
          toggle(false);
        }
      }}
    >
      <Search />
      <input
        type="search"
        aria-label="Search areas"
        placeholder="Search an area or ward"
        value={q}
        onFocus={() => toggle(true)}
        onClick={() => toggle(true)}
        onChange={(e) => {
          setQ(e.target.value);
          toggle(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && list.length) select(list[0]);
          if (e.key === "ArrowDown" && !open) {
            toggle(true);
            e.preventDefault();
            return;
          }
          if (e.key === "ArrowDown" && open) {
            e.preventDefault();
            e.currentTarget.parentElement?.querySelector("button")?.focus();
          }
        }}
      />
      {open && (
        <div
          className="results"
          onKeyDown={(e) => {
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
            e.preventDefault();
            const node = e.target as HTMLElement;
            const next =
              e.key === "ArrowDown"
                ? node.nextElementSibling
                : (node.previousElementSibling ??
                  e.currentTarget.parentElement?.querySelector("input"));
            if (next instanceof HTMLElement) next.focus();
          }}
        >
          {!list.length && <p role="status">No matching ward</p>}
          {list.map((w) => (
            <button key={w.id} onClick={() => select(w)}>
              <MapPin size={16} />
              {w.name}
              <small>
                {w.corporation} · {w.ward_no}
              </small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function WardRows({
  rows,
  pick,
  ranked = false,
  green = false,
}: {
  rows: (Ward & { rank?: number; score?: number })[];
  pick: (w: Ward) => void;
  ranked?: boolean;
  green?: boolean;
}) {
  return (
    <div className="ward-rows">
      {rows.map((w, i) => (
        <button
          key={w.id}
          onClick={() => pick(w)}
          style={i < 8 ? { animationDelay: i * 35 + "ms" } : undefined}
        >
          {ranked && w.score != null && (
            <i
              aria-hidden="true"
              className="rank-bar"
              style={{ width: w.score * 100 + "%" }}
            />
          )}
          <span className="rank">{ranked ? w.rank : i + 1}</span>
          <span>
            {w.name}
            {ranked && (
              <small>
                NDVI {reading(w, false)} · {w.corporation}
              </small>
            )}
            {partial(w) && <small>partial data</small>}
          </span>
          <b>
            {green ? "NDVI " : ""}
            {reading(w, !green)}
          </b>
          <ChevronRight size={16} />
        </button>
      ))}
    </div>
  );
}

type Site = {
  id: string;
  name: string;
  temperature: number;
  ndvi: number;
  rank: number;
};
function Sites({ data }: { data: Publication }) {
  const [sites, set] = useState<Site[] | null>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    async function load() {
      const all: Site[] = [];
      do {
        const r = await fetch(
          data.base + "/sites?limit=500&offset=" + all.length,
          { signal: ctrl.signal },
        );
        if (!r.ok) throw Error();
        const page = await r.json();
        if (page.release !== data.release) throw Error();
        all.push(...page.rankings);
        if (all.length >= page.total) break;
        if (!page.rankings.length) throw Error();
      } while (true);
      if (!ctrl.signal.aborted) set(all);
    }
    load().catch(() => {
      if (!ctrl.signal.aborted) set(null);
    });
    return () => ctrl.abort();
  }, [data, attempt]);
  return (
    <details>
      <summary>Planting sites</summary>
      <p>
        Hotter ground and less vegetation each count for half the site rank.
        Check the land on the ground and get permission.
      </p>
      {sites === undefined ? (
        <p role="status">Loading sites…</p>
      ) : sites === null ? (
        <button
          onClick={() => {
            set(undefined);
            retry(attempt + 1);
          }}
        >
          Sites unavailable · Retry
        </button>
      ) : sites.length ? (
        <ol>
          {sites.map((site) => (
            <li key={site.id}>
              {site.rank}. {site.name} · {site.temperature.toFixed(1)}°C · NDVI{" "}
              {site.ndvi.toFixed(2)}
            </li>
          ))}
        </ol>
      ) : (
        <p>Too few sites with comparable data to rank.</p>
      )}
    </details>
  );
}

function Priorities({
  data,
  pick,
}: {
  data: Publication;
  pick: (w: Ward) => void;
}) {
  const [rows, setRows] =
    useState<(Ward & { rank: number; score: number })[]>();
  const [fail, setFail] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    async function load() {
      const rows: (Ward & { rank: number; score: number })[] = [];
      const wards = new Map(data.wards.map((w) => [w.id, w]));
      while (rows.length < data.wards.length) {
        const res = await fetch(
          data.base + "/priorities?limit=500&offset=" + rows.length,
          { signal: ctrl.signal },
        );
        if (!res.ok) throw Error();
        const page = await res.json();
        if (page.release !== data.release || !page.items.length) throw Error();
        for (const { id, rank, score } of page.items) {
          const ward = wards.get(id);
          if (!ward) throw Error();
          rows.push(Object.assign({ rank, score }, ward));
        }
        if (rows.length >= page.total) break;
      }
      if (!ctrl.signal.aborted) setRows(rows);
    }
    load().catch(() => {
      if (!ctrl.signal.aborted) setFail(true);
    });
    return () => ctrl.abort();
  }, [data, attempt]);
  return (
    <>
      <h1>
        <Sprout />
        Where to plant
      </h1>
      <p>
        Ward priority gives equal weight to hotter surfaces and less vegetation.
      </p>
      <div className="notice">
        Check the land on the ground and get permission.
      </div>
      {data.sites_configured ? (
        <Sites data={data} />
      ) : (
        <details>
          <summary>How do I find potential sites?</summary>
          <p>
            Select a ward for possible field checks. Confirmed sites need
            verified outlines of land available for planting. Check ownership,
            utilities, soil and space for roots on site.
          </p>
        </details>
      )}
      {fail ? (
        <button
          onClick={() => {
            setFail(false);
            retry(attempt + 1);
          }}
        >
          Rankings unavailable · Try again
        </button>
      ) : rows ? (
        <WardRows ranked rows={rows} pick={pick} />
      ) : (
        <div className="skeleton" role="status" aria-label="Loading rankings" />
      )}
    </>
  );
}

export function Explore({
  session,
  signIn,
  data,
  requestedPeriod,
  refreshRelease,
  changePeriod,
  heat,
  setHeat,
  about,
  ranked,
  navigate,
}: {
  data: Publication;
  session?: Session | null;
  signIn?: () => void;
  requestedPeriod: string;
  refreshRelease: (signal: AbortSignal) => Promise<void>;
  changePeriod: (p: string) => void;
  heat: boolean;
  setHeat: (v: boolean) => void;
  about: () => void;
  ranked: boolean;
  navigate: (
    page: string,
    area?: string,
    register?: boolean,
    spot?: DriveSpot,
  ) => void;
}) {
  const reports = useList<Drive>(data.base + "/drives");
  const period = data.period;
  const [playbackSession, resetPlayback] = useState(0);
  const [id, select] = useState(() =>
    new URLSearchParams(location.search).get("ward"),
  );
  const [collapsed, collapse] = useState(false);
  const active = data.wards.find((w) => w.id === id);
  const [point, setPoint] = useState<{ lat: number; lng: number }>();
  const [view, setView] = useState<{ id: string; opacity: number }>();
  const opacity =
    active && data.backdrop ? (view?.id === active.id ? view.opacity : 0) : 1;
  const [community, setCommunity] = useState<Location[]>([]);
  const [focus, focusLocation] = useState<Location>();
  const [chosen, choose] = useState<Spot>();
  const selectedSpot = active?.candidates?.find((s) => s === chosen);
  const selectPin = useCallback((spot: Spot) => {
    setPoint(undefined);
    choose(spot);
    collapse(false);
    requestAnimationFrame(() =>
      document
        .getElementById("survey-title")
        ?.scrollIntoView({ block: "nearest" }),
    );
  }, []);
  const local = reports.items?.filter(
    (d) => d.approved && d.area_id === active?.id,
  );
  const pixelURL =
    point && period === "current" && requestedPeriod === period
      ? data.base +
        "/observation?" +
        new URLSearchParams({
          release: data.release,
          metric: heat ? "temperature" : "ndvi",
          lat: point.lat.toFixed(7),
          lon: point.lng.toFixed(7),
        })
      : "";
  const pick = useCallback(
    (ward: Ward, location?: { lat: number; lng: number }) => {
      choose(undefined);
      focusLocation(undefined);
      setPoint(location);
      select(ward.id);
      collapse(false);
      if (matchMedia("(max-width:800px)").matches) window.scrollTo(0, 0);
    },
    [],
  );
  useEffect(() => {
    const u = new URL(location.href);
    if (active) u.searchParams.set("ward", active.id);
    else {
      u.searchParams.delete("ward");
      u.searchParams.delete("compare");
    }
    history.replaceState(null, "", u);
  }, [active]);
  const [expanded, setExpanded] = useState(false);
  const byId = new Map(data.wards.map((ward) => [ward.id, ward]));
  const hottest = data.hotspotIds
    .map((id) => byId.get(id))
    .filter((w): w is Ward => w !== undefined);
  const low = data.wards
    .filter((w) => w.low_vegetation)
    .sort((a, b) => vegetation(a)! - vegetation(b)!);
  const city = data.municipality;
  const top = hottest[0];
  const index = top && vegetation(top);
  const avg = vegetation(city);
  return (
    <div className="workspace">
      <section className="map-wrap">
        <CityMap
          drives={reports.items}
          openDrives={(area) => navigate("drives", area)}
          period={period}
          data={data}
          heat={heat}
          active={active}
          selectedSpot={selectedSpot}
          selectPin={selectPin}
          opacity={opacity}
          community={community}
          focus={focus}
          point={point}
          pick={pick}
          about={about}
        />
        <div className="toolbar">
          <div role="group" aria-label="Map layer" className="switch">
            <button
              aria-pressed={heat}
              onClick={() => {
                setHeat(true);
                if (active) setView({ id: active.id, opacity: 1 });
              }}
            >
              <Thermometer />
              Heat
            </button>
            <button
              aria-pressed={!heat}
              onClick={() => {
                setHeat(false);
                if (active) setView({ id: active.id, opacity: 1 });
              }}
            >
              <Leaf />
              Green cover
            </button>
          </div>
          {!ranked && (
            <label className="period">
              <CalendarDays />
              <select
                aria-label="Observation period"
                value={requestedPeriod}
                onChange={(e) => {
                  resetPlayback((n) => n + 1);
                  changePeriod(e.target.value);
                }}
              >
                {data.periods.map((p) => (
                  <option key={p} value={p}>
                    {p === "current" ? "Latest" : p}
                  </option>
                ))}
              </select>
              <ChevronDown />
            </label>
          )}
        </div>
        {!ranked && (
          <Timeline
            key={playbackSession}
            periods={data.periods}
            period={requestedPeriod}
            change={changePeriod}
            waiting={period !== requestedPeriod}
          />
        )}
        {period !== requestedPeriod && (
          <span role="status" className="season-loading">
            Loading{" "}
            {requestedPeriod === "current" ? "latest data" : requestedPeriod}…
          </span>
        )}
        <span className="credit">USGS Landsat · {data.boundary_source}</span>
      </section>
      <aside className={collapsed ? "folded" : ""}>
        <button
          className="handle"
          aria-expanded={!collapsed}
          onClick={() => collapse(!collapsed)}
        >
          {active?.name ?? (ranked ? "Ward rankings" : "City overview")}
          {collapsed && data.stale ? " · Data may be out of date" : ""}{" "}
          <ChevronDown />
        </button>
        <SearchBox data={data} pick={pick} />
        <div
          className={active ? "scroll-panel ward-detail" : "scroll-panel"}
          key={active?.id ?? String(ranked)}
        >
          {data.stale && (
            <p role="alert">
              Data may be out of date. Showing the last verified release.
            </p>
          )}
          {active && (
            <button
              className="back"
              onClick={() => {
                setView(undefined);
                select(null);
              }}
            >
              <ArrowLeft size={16} />
              {ranked ? "Ward rankings" : "City overview"}
            </button>
          )}
          {active ? (
            <>
              <WardTools
                data={data}
                ward={active}
                session={session}
                signIn={signIn}
                heat={heat}
                opacity={opacity}
                setOpacity={(opacity) => setView({ id: active.id, opacity })}
                point={point}
                publish={setCommunity}
                focus={focusLocation}
                start={(spot) => navigate("drives", active.id, true, spot)}
              />
              {pixelURL && (
                <PixelReading
                  key={JSON.stringify([
                    data.cityId,
                    point?.lat,
                    point?.lng,
                    heat,
                  ])}
                  url={pixelURL}
                  heat={heat}
                  refreshRelease={refreshRelease}
                />
              )}
              <SurveySpots
                data={data}
                ward={active}
                selected={selectedSpot ?? active.candidates?.[0]}
                choose={(spot) => {
                  setPoint(undefined);
                  choose(spot);
                  if (matchMedia("(max-width:800px)").matches)
                    document
                      .querySelector(".map-wrap")
                      ?.scrollIntoView({ block: "center" });
                }}
                latest={() => changePeriod("current")}
                start={(spot) => navigate("drives", active.id, true, spot)}
              />
              <WardCards data={data} ward={active} heat={heat} />
              <Button onClick={() => navigate("drives", active.id, true)}>
                Register a drive here
              </Button>
              <h2 className="mt-5">
                <Sprout />
                Planting drives
              </h2>
              {reports.error ? (
                <button onClick={reports.reload}>Reload drives</button>
              ) : !local ? (
                "Loading…"
              ) : !local.length ? (
                <p>No approved drives here yet.</p>
              ) : (
                <>
                  {local.map((d) => (
                    <p key={d.id}>
                      {d.title} · {statuses[d.status]}
                    </p>
                  ))}
                  <button
                    className="back"
                    onClick={() => navigate("drives", active.id)}
                  >
                    View ward drives <ArrowRight size={16} />
                  </button>
                </>
              )}
            </>
          ) : ranked ? (
            <Priorities data={data} pick={pick} />
          ) : (
            <>
              <h1>Where is it hot?</h1>
              <div className="scene">
                <span>{data.city} average</span>
                <strong>
                  {city.temperature?.mean != null ? (
                    <Count
                      value={city.temperature.mean}
                      digits={1}
                      suffix="°C"
                    />
                  ) : (
                    "Unavailable"
                  )}
                </strong>
                <span>Ground surface temperature</span>
              </div>
              <div className="subhead">
                <button
                  className="hotspot-toggle"
                  aria-controls="hotspot-list"
                  aria-expanded={expanded}
                  onClick={() => setExpanded(!expanded)}
                >
                  <Flame size={19} /> Hottest 10% of wards
                  <span>
                    <Count value={hottest.length} />
                  </span>
                  <ChevronDown size={18} />
                </button>
                <button aria-label="How hotspots work" onClick={about}>
                  <Info size={16} />
                </button>
              </div>
              <div id="hotspot-list" hidden={!expanded}>
                <WardRows rows={hottest} pick={pick} />
              </div>
              {!expanded && top && <WardRows rows={[top]} pick={pick} />}
              {low.length > 0 && (
                <details className="my-3 text-sm">
                  <summary className="cursor-pointer py-2 font-bold">
                    Low vegetation · {low.length} wards
                  </summary>
                  <p>
                    Lowest 10% by NDVI, including ties. This compares wards, not
                    planting suitability.
                  </p>
                  <WardRows rows={low} pick={pick} green />
                </details>
              )}
              <section className="why">
                <h2>
                  <Leaf />
                  Why?
                </h2>
                <p>
                  Tree shade can cool pavement.{" "}
                  {index != null && avg != null && (
                    <>
                      Greenness (NDVI) is <b>{reading(top, false)}</b> in{" "}
                      {top.name} and <b>{reading(city, false)}</b> citywide.
                    </>
                  )}
                </p>
              </section>
              <section className="action">
                <h2>
                  <Sprout />
                  What can I do?
                </h2>
                <p>Check the land on the ground before planting.</p>
                <Button onClick={() => navigate("plant")}>
                  View ward rankings <ArrowRight />
                </Button>
              </section>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
