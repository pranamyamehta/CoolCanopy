import { useEffect, useState } from "react";
import { request } from "./driveApi";
import { shortDate } from "./wardMetrics";

export function signedChange(delta: number) {
  if (delta === 0) return "0.0°C";
  return (
    (delta > 0 ? "+" : "−") +
    (Math.abs(delta) < 0.05 ? "<0.1" : Math.abs(delta).toFixed(1)) +
    "°C"
  );
}
export function changeHeadline(place: string, delta: number) {
  if (delta === 0) return place + " had the same average temperature";
  const amount =
    Math.abs(delta) < 0.05 ? "less than 0.1" : Math.abs(delta).toFixed(1);
  return place + " was " + amount + "°C " + (delta > 0 ? "warmer" : "cooler");
}
type Reading = { before_c: number; after_c: number; change_c: number };
type Comparison =
  | { message: string }
  | { site: Reading; surroundings: Reading; windows: string[][]; note: string };
export function Temperature({ url }: { url: string }) {
  const [result, set] = useState<Comparison | null>();
  useEffect(() => {
    const ctrl = new AbortController();
    request<Comparison>(url, undefined, { signal: ctrl.signal })
      .then((data) => {
        if (!ctrl.signal.aborted) set(data);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) set(null);
      });
    return () => ctrl.abort();
  }, [url]);
  if (!result)
    return (
      <p>
        {result === null ? "Comparison unavailable" : "Checking observations…"}
      </p>
    );
  if ("message" in result) return <p>{result.message}</p>;
  return (
    <>
      <strong>{changeHeadline("The site", result.site.change_c)}</strong>
      <p>
        {result.windows
          .map(
            (pair, i) =>
              (i === 0 ? "Before · " : "After · ") +
              pair.map(shortDate).join(" – "),
          )
          .join(" / ")}
      </p>
      {(
        [
          ["Site", result.site],
          ["Surroundings", result.surroundings],
        ] as const
      ).map(([name, row]) => (
        <p key={name}>
          <b>{name}</b> {row.before_c.toFixed(1)}°C → {row.after_c.toFixed(1)}°C
          ({signedChange(row.change_c)})
        </p>
      ))}
      <p>{result.note}</p>
    </>
  );
}
