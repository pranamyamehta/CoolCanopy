import { Downloads } from "./Downloads";
import { matches } from "./wardMetrics";
import { useState } from "react";
import { TriangleAlert } from "lucide-react";
import { Button } from "./components/ui/button";

type Metric = {
  first?: string;
  last?: string;
  coverage: number;
  recent?: number;
  mean: number | null;
};
export type Ward = {
  candidates?: import("./SurveySpots").Spot[];
  land_cover?: {
    built_up: number;
    vegetation: number;
    water: number;
    other: number;
    coverage: number;
  };
  low_vegetation?: boolean;
  aliases?: string[];
  id: string;
  name: string;
  corporation?: string;
  ward_no?: string;
  temperature: Metric | null;
  ndvi: Metric | null;
};
export type Publication = {
  backdrop?: {
    start: string;
    end: string;
    credit: string;
    frames: { file: string; bounds: number[] }[];
  };
  screening?: {
    start: string;
    end: string;
    sources: {
      collection: string;
      url: string;
      licence: string;
      credit: string;
    }[];
  };
  land_cover_source?: {
    name: string;
    url: string;
    year: number;
    licence: string;
    retrieved: string;
  };
  sites_configured?: boolean;
  period: string;
  cityId: string;
  periods: string[];
  city: string;
  base: string;
  release: string;
  boundary_version: string;
  boundary_source: string;
  municipality: Ward;
  hotspotIds: string[];
  sources: { url: string; licence: string; collection: string }[];
  window?: { start: string; end: string };
  last_updated: string;
  stale: boolean;
  wards: Ward[];
};

function minimum(a?: number, b?: number) {
  return a == null || b == null ? null : Math.min(a, b);
}

export function percent(value: number | null) {
  if (value === null) return "Unavailable";
  if (value < 0.9 && value >= 0.89995) return "<90%";
  if (value < 1 && value >= 0.99995) return ">99.99%";
  return value.toLocaleString("en", {
    style: "percent",
    maximumFractionDigits: 2,
  });
}

export function WardCoverage({
  data,
  period,
  changePeriod,
  heat,
}: {
  data: Publication;
  period: string;
  changePeriod: (value: string) => void;
  heat: boolean;
}) {
  const [query, setQuery] = useState("");
  const [onlyPartial, setOnlyPartial] = useState(false);
  const current = period === "current";
  const wards = data.wards
    .map((ward) => {
      const total = minimum(ward.temperature?.coverage, ward.ndvi?.coverage);
      const recent = current
        ? minimum(ward.temperature?.recent, ward.ndvi?.recent)
        : null;
      const partial = [total, recent].some(
        (value) => value !== null && value < 0.9,
      );
      return { ward, total, recent, partial };
    })
    .filter(
      ({ ward, partial }) => (!onlyPartial || partial) && matches(ward, query),
    )
    .sort((a, b) => a.ward.name.localeCompare(b.ward.name));
  return (
    <section
      className="panel w-full max-w-3xl rounded-3xl p-4 sm:p-6"
      aria-labelledby="coverage"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 id="coverage" className="text-2xl font-extrabold tracking-tight">
          Data quality
        </h1>
        <select
          aria-label="Observation period"
          className="rounded-xl border border-current/25 p-2 text-sm"
          value={period}
          onChange={(e) => changePeriod(e.target.value)}
        >
          {data.periods.map((p) => (
            <option key={p} value={p}>
              {p === "current" ? "Latest" : p + " season"}
            </option>
          ))}
        </select>
      </div>
      {!current && data.window && (
        <p className="text-sm">
          Season {data.window.start} – {data.window.end}
        </p>
      )}
      {data.stale && (
        <p role="alert" className="font-bold mt-2">
          Data may be out of date. Showing the last verified release.
        </p>
      )}
      <p className="text-sm mt-2">
        Updated {new Date(data.last_updated).toLocaleDateString("en-GB")}.
        Coverage uses the lower of ground surface temperature and vegetation
        (NDVI) coverage. Below 90% counts as partial data
        {current ? " for either total or the last 90 days" : ""}.
      </p>
      <div className="flex flex-wrap items-center gap-2 my-3">
        <input
          type="search"
          aria-label="Search wards"
          placeholder="Search wards"
          className="min-w-0 flex-1 rounded-xl border border-current/25 p-2"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Button
          variant={onlyPartial ? "primary" : "ghost"}
          aria-pressed={onlyPartial}
          onClick={() => setOnlyPartial(!onlyPartial)}
        >
          Partial only
        </Button>
      </div>
      <p role="status" className="text-sm font-bold">
        {wards.length} of {data.wards.length} wards
      </p>
      <ul
        aria-label="Data quality"
        tabIndex={0}
        className="mt-2 max-h-[48svh] overflow-y-auto divide-y divide-current/15 border-t border-current/15"
      >
        {wards.map(({ ward, total, recent, partial }) => {
          const metric = heat ? ward.temperature : ward.ndvi;
          const mean = metric?.mean;
          return (
            <li
              key={ward.id}
              className="flex flex-wrap justify-between items-center gap-2 py-3 pr-2"
            >
              <div>
                <strong>{ward.name}</strong>
                <div className="text-xs">
                  {[
                    ward.corporation,
                    ward.ward_no ? "Ward " + ward.ward_no : ward.id,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
                {partial && (
                  <span className="inline-flex items-center gap-1 rounded-md mt-1 px-2 py-1 text-xs font-bold bg-amber-100 text-amber-950">
                    <TriangleAlert size={14} aria-hidden />
                    partial data
                  </span>
                )}
              </div>
              <div className="text-sm tabular-nums sm:text-right">
                <div className="font-bold">
                  {heat ? "Ground surface temperature" : "Vegetation (NDVI)"}{" "}
                  {mean == null
                    ? "Unavailable"
                    : heat
                      ? mean.toFixed(1) + " °C"
                      : mean.toFixed(3)}
                </div>
                {current && metric?.first && metric.last && (
                  <div className="text-xs">
                    Observed {metric.first}
                    {metric.last !== metric.first && " – " + metric.last}
                  </div>
                )}
                <div>
                  {current ? "Total" : "Season"} {percent(total)}
                  {current && " · Last 90 days " + percent(recent)}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {!wards.length ? (
        <p>No matching wards. Try another search or clear the filter.</p>
      ) : (
        <>
          <h2 className="mt-4 font-bold">
            Download{" "}
            {wards.length === data.wards.length
              ? "all wards"
              : "matching wards"}
          </h2>
          <Downloads
            key={period}
            data={data}
            ids={
              wards.length === data.wards.length
                ? []
                : wards.map((r) => r.ward.id)
            }
          />
        </>
      )}
    </section>
  );
}
