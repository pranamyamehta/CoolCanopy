import { Downloads } from "./Downloads";
import { useEffect, useState, useMemo } from "react";
import { GitCompareArrows, Leaf, Sprout, Thermometer, X } from "lucide-react";
import { percent, type Ward, type Publication } from "./WardCoverage";
import { partial, reading, shortDate, temp, vegetation } from "./wardMetrics";

type Metric = "temperature" | "ndvi";
type Season = { year: string; readings: Record<string, Pick<Ward, Metric>> };
type Insights = {
  release: string;
  priority: Record<string, number | null>;
  total: number;
  start: string;
  end: string;
  history: Season[];
};

export function headline(wards: Ward[], heat: boolean) {
  const metric = heat ? temp : vegetation;
  if (wards.some((w) => metric(w) == null))
    return "Some readings are unavailable.";
  const sorted = [...wards].sort((a, b) => metric(b)! - metric(a)!);
  const first = sorted[0],
    last = sorted[sorted.length - 1];
  const gap = (metric(first)! - metric(last)!).toFixed(heat ? 1 : 2);
  if (Number(gap) === 0)
    return heat ? "Ground temperatures are alike." : "Green cover is alike.";
  return heat
    ? first.name +
        " is " +
        gap +
        "°C hotter than " +
        last.name +
        " at ground level."
    : first.name + " is greener than " + last.name + " by " + gap + " NDVI.";
}

function Spark({
  values,
  scale,
}: {
  values: (number | null)[];
  scale: number[];
}) {
  const min = Math.min(...scale),
    max = Math.max(...scale);
  const points = values.map((v, i) =>
    v == null
      ? null
      : {
          x: 4 + (120 * i) / (values.length - 1),
          y: max === min ? 17 : 30 - (26 * (v - min)) / (max - min),
        },
  );
  return (
    <svg viewBox="0 0 128 34" aria-hidden="true" className="trend">
      {points.map((p, i) => {
        const prev = points[i - 1];
        return (
          p && (
            <g key={i}>
              {prev && (
                <line
                  x1={prev.x}
                  y1={prev.y}
                  x2={p.x}
                  y2={p.y}
                  stroke="currentColor"
                  strokeWidth="2"
                />
              )}
              <circle
                cx={p.x}
                cy={p.y}
                r={i === points.length - 1 ? 3.4 : 2.3}
                fill="currentColor"
              />
            </g>
          )
        );
      })}
    </svg>
  );
}

function Measurement({
  ward,
  metric,
  history,
  scale,
}: {
  ward: Ward;
  metric: Metric;
  history: Season[];
  scale: number[];
}) {
  const heat = metric === "temperature";
  const values = history.map(
    (s) => s.readings[ward.id]?.[metric]?.mean ?? null,
  );
  const first = values[0],
    last = values.at(-1);
  const diff =
    first != null && last != null && history[0]?.year === "2021"
      ? last - first
      : null;
  const delta = diff == null ? null : Number(diff.toFixed(heat ? 1 : 2));
  return (
    <div className={heat ? "ground" : "greenery"}>
      <span>
        {heat ? <Thermometer size={15} /> : <Leaf size={15} />}
        {heat ? "Ground surface temperature" : "Green cover (NDVI)"}
      </span>
      <strong>{reading(ward, heat)}</strong>
      {history.length > 1 && (
        <>
          <small>
            Season · {history[0].year}–{history.at(-1)?.year}
          </small>
          <Spark values={values} scale={scale} />
          <b>
            {delta == null
              ? "Change unavailable"
              : (delta > 0 ? "+" : "") +
                delta.toFixed(heat ? 1 : 2) +
                (heat ? "°C" : "") +
                " change"}
          </b>
        </>
      )}
    </div>
  );
}

function Quality({ ward, history }: { ward: Ward; history: Season[] }) {
  return (
    <details className="ward-quality">
      <summary>
        Data quality ·{" "}
        {ward.temperature && ward.ndvi
          ? percent(Math.min(ward.temperature.coverage, ward.ndvi.coverage)) +
            " coverage"
          : "Missing readings"}
        {partial(ward) && <em>partial data</em>}
      </summary>
      {(["temperature", "ndvi"] as const).map((key) => {
        const m = ward[key];
        return (
          <p key={key}>
            <b>{key === "temperature" ? "Heat" : "Green cover"}</b>{" "}
            {m ? percent(m.coverage) : "Unavailable"}
            {m?.recent != null && " · " + percent(m.recent) + " recent"}
            {m?.first && m.last && (
              <>
                <br />
                Observed {shortDate(m.first)} – {shortDate(m.last)}
              </>
            )}
          </p>
        );
      })}
      {history.length > 0 && (
        <table>
          <caption>Seasonal averages and coverage</caption>
          <thead>
            <tr>
              <th>Year</th>
              <th>Heat</th>
              <th>NDVI</th>
            </tr>
          </thead>
          <tbody>
            {history.map((s) => {
              const row = s.readings[ward.id];
              return (
                <tr key={s.year}>
                  <th>
                    {s.year}
                    {row && partial({ ...ward, ...row }) && (
                      <small> partial data</small>
                    )}
                  </th>
                  {(["temperature", "ndvi"] as const).map((key) => {
                    const m = row?.[key];
                    return (
                      <td key={key}>
                        {m?.mean == null
                          ? "Unavailable"
                          : m.mean.toFixed(key === "temperature" ? 1 : 2) +
                            (key === "temperature" ? "°C" : "") +
                            " · " +
                            percent(m.coverage)}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </details>
  );
}

export function WardCards({
  children,
  locations,
  data,
  ward,
  heat,
}: {
  data: Publication;
  ward: Ward;
  heat: boolean;
  children?: React.ReactNode;
  locations?: React.ReactNode;
}) {
  const [others, setOthers] = useState<string[]>(() => {
    const params = new URLSearchParams(location.search);
    if (params.get("ward") !== ward.id) return [];
    return [...new Set(params.getAll("compare"))]
      .filter((id) => id !== ward.id && data.wards.some((w) => w.id === id))
      .slice(0, 2);
  });
  useEffect(() => {
    const u = new URL(location.href);
    u.searchParams.delete("compare");
    others.forEach((id) => u.searchParams.append("compare", id));
    window.history.replaceState(null, "", u);
  }, [others]);
  const wards = [
    ward,
    ...others
      .map((id) => data.wards.find((w) => w.id === id))
      .filter((w): w is Ward => !!w),
  ];
  const ids = new URLSearchParams();
  wards.forEach((w) => ids.append("ids", w.id));
  const query = ids.toString();
  const [result, setResult] = useState<{
    url: string;
    info: Insights | null;
  }>();
  const [retry, again] = useState(0);
  const url = data.base + "/ward-insights?" + query;
  const release = data.release;
  useEffect(() => {
    const ctrl = new AbortController();
    fetch(url, { signal: ctrl.signal })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const info: Insights = await r.json();
        if (info.release !== release) throw Error();
        if (!ctrl.signal.aborted) setResult({ url, info });
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setResult({ url, info: null });
      });
    return () => ctrl.abort();
  }, [url, release, retry]);
  const info =
    result?.url === url && (!result.info || result.info.release === release)
      ? result.info
      : undefined;
  const seasons =
    info?.history.filter(
      (s) => data.period === "current" || s.year <= data.period,
    ) ?? [];
  // A missing year breaks the line instead of implying an observation.
  const byYear = new Map(seasons.map((s) => [s.year, s]));
  const lastYear = Number(seasons.at(-1)?.year ?? 2020);
  const history: Season[] = Array.from(
    { length: lastYear - 2021 + 1 },
    (_, i) => {
      const year = String(2021 + i);
      return byYear.get(year) ?? { year, readings: {} };
    },
  );

  const scale = (key: Metric) =>
    history.flatMap((s) =>
      wards
        .map((w) => s.readings[w.id]?.[key]?.mean)
        .filter((n): n is number => n != null),
    );
  const options = useMemo(
    () =>
      data.wards
        .filter((w) => w.id !== ward.id && !others.includes(w.id))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((w) => (
          <option key={w.id} value={w.id}>
            {w.name} · {w.corporation} · {w.ward_no}
          </option>
        )),
    [data.wards, ward.id, others],
  );
  const temps = data.wards.map(temp).filter((n): n is number => n != null);
  return (
    <section className="ward-cards">
      <h1>{wards.length === 1 ? ward.name : "Compare wards"}</h1>
      {children}
      <div className="compare">
        <GitCompareArrows size={18} />
        <select
          aria-label="Compare"
          value=""
          disabled={wards.length === 3 || !options.length}
          onChange={(e) => setOthers([...others, e.target.value])}
        >
          <option value="" disabled>
            {wards.length === 3
              ? "3 of 3 wards selected"
              : "Compare with another ward"}
          </option>
          {options}
        </select>
      </div>
      {wards.length > 1 && <h2 aria-live="polite">{headline(wards, heat)}</h2>}
      {wards.map((w) => {
        const value = temp(w);
        const rank = info?.priority[w.id];
        return (
          <article key={w.id} className="ward-summary">
            <header>
              <div>
                {wards.length > 1 && <h3>{w.name}</h3>}
                {w.corporation} · Ward {w.ward_no}
              </div>
              {w.id !== ward.id && (
                <button
                  aria-label={"Remove " + w.name}
                  onClick={() => setOthers(others.filter((id) => id !== w.id))}
                >
                  <X size={17} />
                </button>
              )}
            </header>
            <div className="measurements">
              {(["temperature", "ndvi"] as const).map((key) => (
                <Measurement
                  key={key}
                  metric={key}
                  ward={w}
                  history={history}
                  scale={scale(key)}
                />
              ))}
            </div>
            <div className="ward-ranks">
              <span>
                Heat rank{" "}
                <b>
                  {value == null
                    ? "Unavailable"
                    : 1 +
                      temps.filter((n) => n > value).length +
                      " / " +
                      temps.length}
                </b>
              </span>
              <span>
                Latest planting priority{" "}
                <b>
                  {rank != null
                    ? rank + " / " + info?.total
                    : info === undefined
                      ? "…"
                      : info === null
                        ? "Unavailable"
                        : "Unranked"}
                </b>
              </span>
            </div>
            {ward.id === w.id && locations}
            <Quality ward={w} history={history} />
            {w.low_vegetation && (
              <p className="text-sm font-bold">
                Low vegetation · bottom 10% by NDVI
              </p>
            )}
            <details className="ward-quality">
              <summary>
                Land cover
                {data.land_cover_source && " · " + data.land_cover_source.year}
              </summary>
              {w.land_cover && data.land_cover_source ? (
                <>
                  <p>
                    Historical baseline · independent of the selected period.
                  </p>
                  <table>
                    <tbody>
                      {(
                        ["built_up", "vegetation", "water", "other"] as const
                      ).map((k, i) => (
                        <tr key={k}>
                          <th scope="row">
                            {
                              [
                                "Built-up",
                                "Vegetation",
                                "Permanent water",
                                "Other",
                              ][i]
                            }
                          </th>
                          <td>{(100 * w.land_cover![k]).toFixed(1)}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p>
                    Mapped {(w.land_cover.coverage * 100).toFixed(1)}% of this
                    ward{w.land_cover.coverage < 0.9 ? " · partial data" : ""}.
                    Shares use mapped land and water. Vegetation includes crops
                    and wetlands.
                  </p>
                  <p>
                    <a className="underline" href={data.land_cover_source.url}>
                      {data.land_cover_source.name}
                    </a>{" "}
                    · {data.land_cover_source.licence} · Retrieved{" "}
                    {shortDate(data.land_cover_source.retrieved)}
                  </p>
                </>
              ) : (
                <p>No verified land-cover assessment in this release.</p>
              )}
            </details>
          </article>
        );
      })}
      <p className="period-note">
        {data.period === "current" ? "Latest" : data.period + " season"} · City
        average {reading(data.municipality, true)} · NDVI{" "}
        {reading(data.municipality, false)}
      </p>
      {info === null ? (
        <button
          className="back"
          onClick={() => {
            setResult(undefined);
            again(retry + 1);
          }}
        >
          History and ranks unavailable · Retry
        </button>
      ) : !info ? (
        <div
          role="status"
          aria-label="Loading ward history"
          className="skeleton"
        />
      ) : history.length > 1 && byYear.has("2021") ? (
        <p className="period-note">
          Change since 2021 · {shortDate("2021-" + info.start).slice(0, -5)} –{" "}
          {shortDate("2021-" + info.end).slice(0, -5)} each year
        </p>
      ) : (
        <p>
          {data.period === "2021"
            ? "2021 is the baseline."
            : "No matching seasons to compare."}
        </p>
      )}
      <Downloads data={data} ids={wards.map((w) => w.id)} />
      <div className="plant-guide">
        <h2>
          <Sprout />
          Plant here
        </h2>
        <p>
          Priority weighs heat and low green cover equally. Check the land on
          the ground and get permission before planting.
        </p>
        <details>
          <summary>What to check</summary>
          <p>
            Confirm ownership, space for roots, water access and buried
            utilities. Ward ranks don’t identify available plots.
          </p>
        </details>
      </div>
    </section>
  );
}
