import { useEffect, useState } from "react";
import { request } from "./driveApi";
import { shortDate } from "./wardMetrics";

type Pixel = {
  observed: string;
  age_days: number;
  older: boolean;
  scene: string;
  value: number;
  cutoff: string;
};
export function PixelReading({ url, heat }: { url: string; heat: boolean }) {
  const [result, set] = useState<Pixel | null>();
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    request<{ observation: Pixel | null }>(url, undefined, {
      signal: ctrl.signal,
    })
      .then((r) => {
        if (!ctrl.signal.aborted) set(r.observation);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) fail(true);
      });
    return () => ctrl.abort();
  }, [url, attempt]);
  if (failed)
    return (
      <button
        className="back"
        onClick={() => {
          fail(false);
          retry((n) => n + 1);
        }}
      >
        Pixel unavailable · Retry
      </button>
    );
  return (
    <div role="status" className="notice pixel-reading">
      {result === undefined ? (
        "Checking observation…"
      ) : result === null ? (
        "No valid pixel at this point."
      ) : (
        <>
          <strong>
            Selected pixel · {result.value.toFixed(heat ? 1 : 2)}
            {heat ? "°C" : " NDVI"}
          </strong>
          <p>
            Observed {shortDate(result.observed)} · {result.age_days} days old
            at {shortDate(result.cutoff)}
            {result.older ? " · Older than 90 days" : ""}
          </p>
          <small>Scene {result.scene}</small>
        </>
      )}
    </div>
  );
}
