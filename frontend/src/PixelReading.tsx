import { useEffect, useRef, useState } from "react";
import { request, RequestError } from "./driveApi";
import { shortDate } from "./wardMetrics";

type Pixel = {
  observed: string;
  age_days: number;
  older: boolean;
  scene: string;
  value: number;
  cutoff: string;
};
export function PixelReading({
  url,
  heat,
  refreshRelease,
}: {
  url: string;
  heat: boolean;
  refreshRelease: (signal: AbortSignal) => Promise<void>;
}) {
  // A release change updates the URL but preserves this point's retry budget.
  const refreshed = useRef(false);
  const [attempt, retry] = useState(0);
  const [response, set] = useState<{
    url: string;
    observation?: Pixel | null;
    error?: string;
  }>();
  useEffect(() => {
    const ctrl = new AbortController();
    const { signal } = ctrl;
    async function read() {
      try {
        const { observation } = await request<{ observation: Pixel | null }>(
          url,
          undefined,
          { signal },
        );
        if (!signal.aborted) set({ url, observation });
      } catch (error) {
        if (signal.aborted) return;
        const conflict = error instanceof RequestError && error.status === 409;
        if (conflict && !refreshed.current) {
          refreshed.current = true;
          try {
            await refreshRelease(signal);
            return; // The new snapshot supplies a new URL for this point.
          } catch {
            if (signal.aborted) return;
          }
        }
        set({
          url,
          error: conflict
            ? "Couldn’t update the map."
            : "Couldn’t load the satellite value.",
        });
      }
    }
    void read();
    return () => ctrl.abort();
  }, [url, attempt, refreshRelease]);
  const current = response?.url === url ? response : undefined;
  if (current?.error)
    return (
      <div className="notice pixel-reading" role="status">
        {current.error}{" "}
        <button
          className="back"
          onClick={() => {
            refreshed.current = false;
            set(undefined);
            retry((n) => n + 1);
          }}
        >
          Retry
        </button>
      </div>
    );
  const result = current?.observation;
  return (
    <div role="status" className="notice pixel-reading">
      {result === undefined ? (
        "Checking observation…"
      ) : result === null ? (
        "No satellite value for this spot"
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
