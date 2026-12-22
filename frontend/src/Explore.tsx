import { Count, Timeline } from "./Motion";
import { useState, useEffect, useCallback, useMemo } from "react";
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
  ArrowUpRight,
  CalendarDays,
  Thermometer,
  Info,
  GitCompareArrows,
} from "lucide-react";
import { Button } from "./components/ui/button";
import CityMap from "./CityMap";
import type { Publication, Ward } from "./WardCoverage";
import { percent } from "./WardCoverage";
import {
  reading,
  vegetation,
  matches,
  shortDate,
  partial,
} from "./wardMetrics";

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
    .sort((a, b) => a.name.localeCompare(b.name));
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
        if (e.key === "Escape") toggle(false);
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
          if (e.key === "ArrowDown") {
            e.preventDefault();
            e.currentTarget.parentElement?.querySelector("button")?.focus();
          }
        }}
      />
      {open && (
        <div className="results">
          {!list.length && <p>No matching ward</p>}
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
}: {
  rows: (Ward & { rank?: number; score?: number })[];
  pick: (w: Ward) => void;
  ranked?: boolean;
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
          <b>{reading(w, true)}</b>
          <ChevronRight size={16} />
        </button>
      ))}
    </div>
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
      <details>
        <summary>Why wards instead of exact sites?</summary>
        <p>
          We need verified, openly licensed outlines of land available for
          planting. Check ownership, utilities, soil and space for roots on
          site.
        </p>
      </details>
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

function Details({
  data,
  ward,
  period,
  heat,
}: {
  data: Publication;
  ward: Ward;
  period: string;
  heat: boolean;
}) {
  const [compare, setCompare] = useState("");
  const [drives, setDrives] = useState<
    { id: string; title: string; status: string }[] | null
  >();
  useEffect(() => {
    const ctrl = new AbortController();
    fetch(data.base + "/drives?area_id=" + encodeURIComponent(ward.id), {
      signal: ctrl.signal,
    })
      .then((r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then((d) => {
        if (!ctrl.signal.aborted) setDrives(d);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setDrives(null);
      });
    return () => ctrl.abort();
  }, [ward.id, data.base]);
  const options = useMemo(
    () =>
      data.wards
        .filter((w) => w !== ward)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((w) => (
          <option value={w.id} key={w.id}>
            {w.name} · {w.corporation}
          </option>
        )),
    [data.wards, ward],
  );
  const second = data.wards.find((w) => w.id === compare);
  const metric = heat ? ward.temperature : ward.ndvi;
  return (
    <>
      <h1>{ward.name}</h1>
      <p>
        {ward.corporation} · Ward {ward.ward_no}{" "}
        {partial(ward) && <b> · partial data</b>}
      </p>
      <label className="compare">
        <GitCompareArrows size={18} /> Compare
        <select value={compare} onChange={(e) => setCompare(e.target.value)}>
          <option value="">City average</option>
          {options}
        </select>
      </label>
      <table>
        <thead>
          <tr>
            <th>Ward</th>
            <th>Heat</th>
            <th>NDVI</th>
          </tr>
        </thead>
        <tbody>
          {[ward, second ?? data.municipality].map((w, i) => (
            <tr key={i}>
              <td>
                {i && !second ? "City average" : w.name}
                {i === 1 && partial(w) && " · partial data"}
              </td>
              <td>{reading(w, true)}</td>
              <td>{reading(w, false)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>Heat is ground surface temperature. NDVI measures greenness.</p>
      {metric && (
        <div className="notice">
          {heat ? "Heat" : "NDVI"} coverage {percent(metric.coverage)}
          {metric.recent != null && " · " + percent(metric.recent) + " recent"}
          {metric.first && metric.last && (
            <div>
              Observed {shortDate(metric.first)} – {shortDate(metric.last)}
            </div>
          )}
        </div>
      )}
      <a
        className="back"
        href={
          data.base +
          "/exports?period=" +
          period +
          "&ids=" +
          encodeURIComponent(ward.id) +
          (second ? "&ids=" + encodeURIComponent(second.id) : "")
        }
      >
        Download CSV <ArrowUpRight size={16} />
      </a>
      <h2>
        <Sprout />
        Planting drives
      </h2>
      {drives === undefined ? (
        "Loading…"
      ) : drives === null ? (
        "Drive list unavailable"
      ) : !drives.length ? (
        <p>No approved drives here yet.</p>
      ) : (
        drives.map((d) => (
          <p key={d.id}>
            {d.title} · {d.status.replace("_", " ")}
          </p>
        ))
      )}
    </>
  );
}

export function Explore({
  data,
  requestedPeriod,
  changePeriod,
  heat,
  setHeat,
  about,
  ranked,
  navigate,
}: {
  data: Publication;
  requestedPeriod: string;
  changePeriod: (p: string) => void;
  heat: boolean;
  setHeat: (v: boolean) => void;
  about: () => void;
  ranked: boolean;
  navigate: (page: string) => void;
}) {
  const period = data.period;
  const [playbackSession, resetPlayback] = useState(0);
  const [id, select] = useState(() =>
    new URLSearchParams(location.search).get("ward"),
  );
  const [collapsed, collapse] = useState(false);
  const active = data.wards.find((w) => w.id === id);
  const pick = useCallback((ward: Ward) => {
    select(ward.id);
    collapse(false);
    if (matchMedia("(max-width:800px)").matches) window.scrollTo(0, 0);
  }, []);
  useEffect(() => {
    const u = new URL(location.href);
    if (active) u.searchParams.set("ward", active.id);
    else u.searchParams.delete("ward");
    history.replaceState(null, "", u);
  }, [active]);
  const [expanded, setExpanded] = useState(false);
  const byId = new Map(data.wards.map((ward) => [ward.id, ward]));
  const hottest = data.hotspotIds
    .map((id) => byId.get(id))
    .filter((w): w is Ward => w !== undefined);
  const city = data.municipality;
  const top = hottest[0];
  const index = top && vegetation(top);
  const avg = vegetation(city);
  return (
    <div className="workspace">
      <section className="map-wrap">
        <CityMap
          period={period}
          data={data}
          heat={heat}
          active={active}
          pick={pick}
          about={about}
        />
        <div className="toolbar">
          <div role="group" aria-label="Map layer" className="switch">
            <button aria-pressed={heat} onClick={() => setHeat(true)}>
              <Thermometer />
              Heat
            </button>
            <button aria-pressed={!heat} onClick={() => setHeat(false)}>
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
        <span className="credit">USGS Landsat · {data.boundary_source}</span>
      </section>
      <aside className={collapsed ? "folded" : ""}>
        <button
          className="handle"
          aria-expanded={!collapsed}
          onClick={() => collapse(!collapsed)}
        >
          {active?.name ?? (ranked ? "Ward rankings" : "City overview")}{" "}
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
            <button className="back" onClick={() => select(null)}>
              <ArrowLeft size={16} />
              {ranked ? "Ward rankings" : "City overview"}
            </button>
          )}
          {active ? (
            <Details
              key={active.id}
              data={data}
              ward={active}
              period={period}
              heat={heat}
            />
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
