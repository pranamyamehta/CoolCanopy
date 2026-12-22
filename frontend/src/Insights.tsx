import { useEffect, useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  LabelList,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from "recharts";
import {
  ChartLine,
  MapPin,
  Sprout,
  TrendingDown,
  TrendingUp,
  ArrowUpRight,
  CalendarDays,
} from "lucide-react";
import { request, useList, type Drive, statuses } from "./driveApi";
import { Temperature, changeHeadline, signedChange } from "./Temperature";
import { percent } from "./WardCoverage";
import { shortDate } from "./wardMetrics";

import { SinceUpdate, type Update } from "./SinceUpdate";
import "./insights.css";

type Change = {
  id: string;
  name: string;
  before: number;
  after: number;
  coverage: number;
  change: number;
};
type Summary = {
  update: Update | null;
  start: string;
  end: string;
  last_updated: string;
  stale: boolean;
  total: number;
  trend: {
    year: number;
    temperature: { mean: number; coverage: number } | null;
  }[];
  changes: Change[];
};

function CityTrend({ city, data }: { city: string; data: Summary }) {
  const points = data.trend.map((t) => ({
    year: t.year,
    mean: t.temperature?.mean ?? null,
  }));
  const first = points[0],
    last = points.at(-1);
  let title = "City temperatures by year";
  if (first?.mean != null && last?.mean != null && last.year !== first.year) {
    title =
      last.mean === first.mean
        ? "The city average was the same in " + first.year + " and " + last.year
        : changeHeadline(city, last.mean - first.mean) +
          " in " +
          last.year +
          " than in " +
          first.year;
  }
  return (
    <section className="insight-panel">
      <div className="insight-label">
        <ChartLine />
        City trend
      </div>
      <h2>{title}</h2>
      {points.some((p) => p.mean != null) ? (
        <>
          {points.some((p) => p.mean == null) && (
            <p>Gaps mark unavailable seasons.</p>
          )}
          <div className="trend-plot" aria-hidden="true">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={points}
                margin={{ top: 34, bottom: 0, left: 21, right: 21 }}
                accessibilityLayer={false}
              >
                <defs>
                  <linearGradient id="city-fill" x1="0" y1="0" x2="0" y2="1">
                    <stop
                      offset="0%"
                      stopColor="var(--warm)"
                      stopOpacity={0.25}
                    />
                    <stop
                      offset="100%"
                      stopColor="var(--warm)"
                      stopOpacity={0.015}
                    />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  vertical={false}
                  stroke="var(--line)"
                  strokeDasharray="4 4"
                />
                <XAxis
                  dataKey="year"
                  interval={0}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 12, fill: "var(--sub)" }}
                />
                <YAxis hide domain={["dataMin - 0.5", "dataMax + 0.5"]} />
                <Area
                  type="linear"
                  dataKey="mean"
                  stroke="var(--warm)"
                  strokeWidth={3}
                  fill="url(#city-fill)"
                  dot={{ r: 4, fill: "var(--surface)", strokeWidth: 3 }}
                  isAnimationActive={false}
                >
                  <LabelList
                    dataKey="mean"
                    position="top"
                    offset={11}
                    formatter={(v) =>
                      typeof v === "number" ? v.toFixed(1) + "°" : ""
                    }
                    fill="var(--ink)"
                    fontWeight={800}
                    fontSize={13}
                  />
                </Area>
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <details>
            <summary>Yearly readings and coverage</summary>
            <table>
              <thead>
                <tr>
                  <th>Year</th>
                  <th>Temperature</th>
                  <th>Coverage</th>
                </tr>
              </thead>
              <tbody>
                {data.trend.map(({ year, temperature: t }) => (
                  <tr key={year}>
                    <th>{year}</th>
                    <td>{t ? t.mean.toFixed(2) + "°C" : "Unavailable"}</td>
                    <td>
                      {t ? percent(t.coverage) : "—"}{" "}
                      {t && t.coverage < 0.9 && "partial data"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      ) : (
        <p>No matching seasons available.</p>
      )}
    </section>
  );
}

function Extremes({
  rows,
  max,
  warm,
}: {
  rows: Change[];
  max: number;
  warm: boolean;
}) {
  const top = rows.filter((r, i) => i < 3 || r.change === rows[2]?.change);
  return (
    <div className={warm ? "ward-shifts warmer" : "ward-shifts cooler"}>
      <h3>
        {warm ? <TrendingUp /> : <TrendingDown />}
        {warm ? "Most warming" : "Most cooling"}
      </h3>
      {!top.length && <p>No wards {warm ? "warmed" : "cooled"}.</p>}
      {top.map((w) => (
        <div
          key={w.id}
          className="shift-row"
          title={w.before.toFixed(2) + "°C → " + w.after.toFixed(2) + "°C"}
        >
          <span>
            {w.name}
            {w.coverage < 0.9 && <small> · partial data</small>}
          </span>
          <div className="shift-track" aria-hidden="true">
            <i style={{ width: (Math.abs(w.change) * 100) / max + "%" }} />
          </div>
          <b>{signedChange(w.change)}</b>
        </div>
      ))}
    </div>
  );
}

function WardChanges({ data }: { data: Summary }) {
  const warm = data.changes.filter((w) => w.change > 0).reverse();
  const cool = data.changes.filter((w) => w.change < 0);
  const max = Math.max(warm[0]?.change ?? 0, Math.abs(cool[0]?.change ?? 0));
  const unchanged = data.changes.length - warm.length - cool.length;
  return (
    <section className="insight-panel">
      <div className="insight-label">
        <MapPin />
        Ward changes{" "}
        {data.trend.length > 1 &&
          " · " + data.trend[0].year + "–" + data.trend.at(-1)?.year}
      </div>
      {data.changes.length ? (
        <>
          <h2>
            {warm.length} {warm.length === 1 ? "ward" : "wards"} warmed,{" "}
            {cool.length} cooled
            {unchanged > 0 && ", " + unchanged + " unchanged"}
          </h2>
          <Extremes rows={warm} max={max} warm />
          <Extremes rows={cool} max={max} warm={false} />
          {data.total > data.changes.length && (
            <p>
              {data.total - data.changes.length} wards lack matching readings.
            </p>
          )}
        </>
      ) : (
        <p>Two matching seasons are needed to compare wards.</p>
      )}
    </section>
  );
}

function DriveResults({
  base,
  onDrives,
}: {
  base: string;
  onDrives: () => void;
}) {
  const drives = useList<Drive>(base + "/drives");
  const [limit, show] = useState(6);
  const approved = drives.items
    ?.filter((d) => d.approved)
    .sort((a, b) => (b.planted_on ?? "").localeCompare(a.planted_on ?? ""));
  return (
    <section className="insight-panel drive-results">
      <div className="insight-label">
        <Sprout />
        Approved drives
      </div>
      <h2>How did temperatures change after planting?</h2>
      {drives.error ? (
        <button onClick={drives.reload}>Reload drives</button>
      ) : !approved ? (
        <p role="status">Checking drives…</p>
      ) : !approved.length ? (
        <p>No approved drives yet.</p>
      ) : (
        <>
          <div className="results-grid">
            {approved.slice(0, limit).map((d) => (
              <article key={d.id}>
                <h3>{d.title}</h3>
                <p>
                  {statuses[d.status]} {d.planted_on && shortDate(d.planted_on)}
                </p>
                {d.planted_on ? (
                  <Temperature
                    url={base + "/drives/" + d.id + "/temperature"}
                  />
                ) : (
                  <p>Too early to measure</p>
                )}
              </article>
            ))}
          </div>
          {approved.length > limit && (
            <button onClick={() => show((n) => n + 6)}>Show more drives</button>
          )}
        </>
      )}
      <button onClick={onDrives}>
        View drives <ArrowUpRight size={16} />
      </button>
    </section>
  );
}

export default function Insights({
  city,
  base,
  onDrives,
}: {
  city: string;
  base: string;
  onDrives: () => void;
}) {
  const [summary, set] = useState<Summary | null>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    request<Summary>(base + "/insights", undefined, { signal: ctrl.signal })
      .then((d) => {
        if (!ctrl.signal.aborted) set(d);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) set(null);
      });
    return () => ctrl.abort();
  }, [base, attempt]);
  return (
    <main className="insights">
      <div className="insights-body">
        <header>
          <div>
            <h1>{city} insights</h1>
            <p>Ground surface temperature · Landsat 8/9</p>
          </div>
          {summary && (
            <div className="season-stamp">
              <CalendarDays size={18} />
              {shortDate("2021-" + summary.start).slice(0, -5)} –{" "}
              {shortDate("2021-" + summary.end).slice(0, -5)} each year
            </div>
          )}
        </header>
        {summary?.stale && (
          <p role="alert">
            Showing the last verified update. Data may be out of date.
          </p>
        )}
        {summary === undefined ? (
          <div className="skeleton" role="status" aria-label="Loading trends" />
        ) : summary === null ? (
          <button
            onClick={() => {
              set(undefined);
              retry((n) => n + 1);
            }}
          >
            Trends unavailable · Retry
          </button>
        ) : (
          <div className="insight-grid">
            <CityTrend data={summary} city={city} />
            <WardChanges data={summary} />
          </div>
        )}
        {summary && (
          <SinceUpdate
            key={summary.last_updated}
            data={summary.update}
            base={base}
          />
        )}
        <DriveResults onDrives={onDrives} base={base} />
        {summary && (
          <p className="updated">Updated {shortDate(summary.last_updated)}</p>
        )}
      </div>
    </main>
  );
}
