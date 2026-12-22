import { Download } from "lucide-react";
import { useState, type MouseEvent } from "react";
import type { Publication } from "./WardCoverage";

export function Downloads({
  data,
  ids,
  previous = false,
}: {
  data: Pick<Publication, "base" | "period" | "release"> &
    Partial<Pick<Publication, "sources" | "boundary_source">>;
  ids: string[];
  previous?: boolean;
}) {
  const [busy, mark] = useState(false);
  const [error, fail] = useState("");
  const params = new URLSearchParams({
    period: data.period,
    release: data.release,
  });
  if (previous) params.set("previous", "true");
  ids.forEach((id) => params.append("ids", id));
  async function save(e: MouseEvent<HTMLAnchorElement>) {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (busy) return;
    const { href, download } = e.currentTarget;
    mark(true);
    fail("");
    try {
      const response = await fetch(href);
      if (response.status === 409) {
        fail("Map data changed. Reload before downloading.");
        return;
      }
      if (!response.ok) throw Error();
      const file = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = file;
      link.download = download;
      link.click();
      setTimeout(() => URL.revokeObjectURL(file), 30000);
    } catch {
      fail("Download failed. Try again in a moment.");
    } finally {
      mark(false);
    }
  }
  return (
    <>
      <div className="ward-exports">
        {(previous ? ["csv"] : ["csv", "geojson"]).map((format) => (
          <a
            key={format}
            aria-disabled={busy}
            onClick={save}
            download={
              previous ? "previous.csv" : "wards-" + data.period + "." + format
            }
            href={data.base + "/exports?" + params + "&format=" + format}
          >
            <Download size={16} />
            {previous
              ? "Previous release CSV"
              : format === "csv"
                ? "CSV"
                : "GeoJSON"}
          </a>
        ))}
      </div>
      {busy && <p role="status">Preparing download…</p>}
      {error && <p role="alert">{error}</p>}
      {!previous && (
        <details className="download-note">
          <summary>Sources and licences</summary>
          <p>
            {data.boundary_source} ·{" "}
            {data.period === "current"
              ? "Latest clear observations"
              : "Seasonal pixel medians"}{" "}
            · Ground surface temperature (°C) and NDVI.
          </p>
          {data.sources?.map((s) => (
            <p key={s.url}>
              <a href={s.url}>
                {s.collection} · {s.licence}
              </a>
            </p>
          ))}
          <a href={data.base + "/sources"}>Full source details</a>
        </details>
      )}
    </>
  );
}
