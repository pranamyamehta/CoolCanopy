import { useState } from "react";
import { History } from "lucide-react";
import { Downloads } from "./Downloads";
import { signedChange } from "./Temperature";
import { shortDate } from "./wardMetrics";

type Stamp = { release: string; checked: string; newest: string };
export type Update = {
  current: Stamp;
  previous: Stamp;
  same: boolean;
  wards: {
    id: string;
    name: string;
    partial: boolean;
    temperature: number;
    ndvi: number;
    movement: "Entered" | "Left" | null;
  }[];
};

function vegetation(value: number) {
  if (!value) return "0.000";
  const magnitude = Math.abs(value);
  return (
    (value > 0 ? "+" : "−") +
    (magnitude < 0.0005 ? "<0.001" : magnitude.toFixed(3))
  );
}

export function SinceUpdate({
  data,
  base,
}: {
  data: Update | null;
  base: string;
}) {
  const [search, setSearch] = useState("");
  const [movement, filter] = useState("");
  const query = search.trim().toLocaleLowerCase();
  const rows =
    data?.wards.filter(
      (w) =>
        (!movement || movement === w.movement) &&
        (w.name + " " + w.id).toLocaleLowerCase().includes(query),
    ) ?? [];
  return (
    <section
      className="insight-panel since-update"
      aria-labelledby="since-title"
    >
      <div className="update-heading">
        <h2 id="since-title">
          <History size={21} />
          Since last update
        </h2>
        {data && (
          <Downloads
            previous
            data={{ base, period: "current", release: data.previous.release }}
            ids={[]}
          />
        )}
      </div>
      {!data ? (
        <p>Ward changes will appear after the next verified update.</p>
      ) : (
        <>
          <div className="update-dates">
            {(["previous", "current"] as const).map((key) => (
              <div key={key}>
                <strong>
                  {key === "previous" ? "Previous" : "Latest"} · Checked{" "}
                  {shortDate(data[key].checked)}
                </strong>
                <p>Newest image · {shortDate(data[key].newest)}</p>
              </div>
            ))}
          </div>
          {data.same ? (
            <p role="status">No new imagery since the last update</p>
          ) : (
            <>
              <p>
                Changes in ground surface temperature and green cover (NDVI).
                Images can come from different days.
              </p>
              <div className="update-filters">
                <input
                  type="search"
                  aria-label="Find a ward in this update"
                  placeholder="Ward name or number"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <select
                  aria-label="Hottest 10% movement"
                  value={movement}
                  onChange={(e) => filter(e.target.value)}
                >
                  <option value="">All wards ({data.wards.length})</option>
                  {(["Entered", "Left"] as const).map((m) => (
                    <option key={m} value={m}>
                      {m} hottest 10% (
                      {data.wards.filter((w) => w.movement === m).length})
                    </option>
                  ))}
                </select>
              </div>
              {!rows.length ? (
                <p role="status">No matching wards.</p>
              ) : (
                <div
                  className="update-list"
                  role="region"
                  aria-label="Ward changes"
                  tabIndex={0}
                >
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">Ward</th>
                        <th scope="col">Heat</th>
                        <th scope="col">NDVI</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((w) => (
                        <tr key={w.id}>
                          <th scope="row">
                            {w.name} <small>· {w.id}</small>
                            {w.movement && (
                              <span>{w.movement} hottest 10%</span>
                            )}
                            {w.partial && (
                              <small className="partial">Partial data</small>
                            )}
                          </th>
                          <td>{signedChange(w.temperature)}</td>
                          <td>{vegetation(w.ndvi)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
