import { coordinates, type DriveSpot } from "./SurveySpots";
import { useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, Check, ShieldCheck } from "lucide-react";
import { Button } from "./components/ui/button";
import type { Ward } from "./WardCoverage";
import { shortDate } from "./wardMetrics";
import { groups, statuses, type Drive } from "./driveApi";

export type Save = (
  path: string,
  body: object,
  message: string,
  method?: "PATCH" | "POST",
) => Promise<void>;

export function WardSelect({
  wards,
  value,
  change,
  all = false,
}: {
  wards: Ward[];
  value: string;
  change: (id: string) => void;
  all?: boolean;
}) {
  return (
    <label>
      Ward
      <select
        required={!all}
        value={value}
        onChange={(e) => change(e.target.value)}
      >
        <option value="">{all ? "All wards" : "Choose a ward"}</option>
        {wards.map((w) => (
          <option key={w.id} value={w.id}>
            {w.name} · {w.corporation} · {w.ward_no}
          </option>
        ))}
      </select>
    </label>
  );
}

function Participants({
  participants,
  setGroups,
  label,
}: {
  participants: string[];
  setGroups: (groups: string[]) => void;
  label: string;
}) {
  return (
    <fieldset className="participants">
      <legend>{label} Select all that apply.</legend>
      {groups.map((g) => (
        <label key={g}>
          <input
            type="checkbox"
            checked={participants.includes(g)}
            onChange={(e) =>
              setGroups(
                e.target.checked
                  ? [...participants, g]
                  : participants.filter((v) => v !== g),
              )
            }
          />
          {g}
        </label>
      ))}
    </fieldset>
  );
}

export function Register({
  wards,
  area,
  initialSpot,
  save,
  close,
  busy,
}: {
  wards: Ward[];
  area: string;
  initialSpot?: DriveSpot;
  save: Save;
  close: () => void;
  busy: boolean;
}) {
  const [spot, setSpot] = useState(initialSpot);
  const [step, go] = useState(0);
  const [id] = useState(() => crypto.randomUUID());
  const [title, setTitle] = useState("");
  const [ward, setWard] = useState(area);
  const [date, setDate] = useState("");
  const [participants, setGroups] = useState<string[]>([]);
  const [capacity, setCapacity] = useState("");
  const [meeting, setMeeting] = useState("");
  const [target, setTarget] = useState("");
  const [boundary, setBoundary] = useState<{ name: string; polygon: object }>();
  const [fileError, setFileError] = useState("");
  const [reading, setReading] = useState(false);
  const labels = ["Location", "Plan", "Review"];
  async function readSite(file: File) {
    setFileError("");
    setBoundary(undefined);
    setReading(true);
    try {
      if (file.size > 100000) throw Error();
      const json = JSON.parse(await file.text());
      const polygon = json.type === "Feature" ? json.geometry : json;
      if (polygon.type !== "Polygon" || polygon.coordinates?.length !== 1)
        throw Error();
      setBoundary({
        name: file.name,
        polygon: { type: "Polygon", coordinates: polygon.coordinates },
      });
    } catch {
      setFileError(
        "Choose one GeoJSON polygon without holes, up to 100 KB, or continue without it.",
      );
    } finally {
      setReading(false);
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (step < 2) {
      go(step + 1);
      return;
    }
    void save(
      "/drives",
      {
        request_id: id,
        capacity: capacity ? Number(capacity) : undefined,
        meeting: capacity ? meeting.trim() : undefined,
        suggestion: spot?.community ? spot.id : undefined,
        permission: spot?.community
          ? new FormData(e.currentTarget).has("verified")
          : undefined,
        candidate:
          spot && !spot.community
            ? {
                id: spot.id,
                release: spot.release,
                field_verified: new FormData(e.currentTarget).has("verified"),
              }
            : undefined,
        title: title.trim(),
        area_id: ward,
        planned_on: date,
        target: Number(target),
        participants,
        footprint: boundary?.polygon,
      },
      "Submitted for approval. Only you and admins can see it for now.",
    );
  }
  return (
    <form className="drive-card wizard" onSubmit={submit}>
      <ol>
        {labels.map((label, i) => (
          <li
            key={label}
            aria-current={step === i ? "step" : undefined}
            className={i <= step ? "reached" : ""}
          >
            <b>{i < step ? <Check size={14} /> : i + 1}</b>
            {label}
          </li>
        ))}
      </ol>
      <fieldset disabled={busy || reading} key={step}>
        {step === 0 ? (
          <>
            <h2>Where will you plant?</h2>
            <label>
              Drive name
              <input
                required
                maxLength={120}
                pattern=".*\S.*"
                title="Enter a drive name"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <WardSelect
              wards={wards}
              value={ward}
              change={(id) => {
                setWard(id);
                setSpot(undefined);
                setBoundary(undefined);
                setFileError("");
              }}
            />
            {spot && (
              <div className="notice">
                Private spot · {coordinates(spot)}{" "}
                <button type="button" onClick={() => setSpot(undefined)}>
                  Remove spot
                </button>
              </div>
            )}
            <details>
              <summary>Site boundary (optional)</summary>
              <p>
                For temperature comparisons, upload a GeoJSON polygon inside the
                ward. The boundary stays private.
              </p>
              {boundary ? (
                <button type="button" onClick={() => setBoundary(undefined)}>
                  Remove {boundary.name}
                </button>
              ) : (
                <input
                  type="file"
                  aria-label="Site boundary"
                  accept=".geojson,.json"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void readSite(f);
                    e.target.value = "";
                  }}
                />
              )}
            </details>
            {fileError && <p role="alert">{fileError}</p>}
          </>
        ) : step === 1 ? (
          <>
            <h2>What’s the plan?</h2>
            <label>
              Planned date
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
            <label>
              Tree target
              <input
                type="number"
                inputMode="numeric"
                required
                min="1"
                max="10000000"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
              />
            </label>
            <label>
              Volunteer places (optional)
              <input
                type="number"
                min={1}
                max={10000}
                value={capacity}
                onChange={(e) => setCapacity(e.target.value)}
              />
            </label>
            {capacity && (
              <label>
                Public meeting point (optional)
                <input
                  value={meeting}
                  maxLength={150}
                  placeholder="Public landmarks only"
                  onChange={(e) => setMeeting(e.target.value)}
                />
              </label>
            )}
            <Participants
              participants={participants}
              setGroups={setGroups}
              label="Who’s taking part?"
            />
            <p>
              Check the land on the ground and get permission before planting.
            </p>
          </>
        ) : (
          <>
            <h2>Review your drive</h2>
            <strong>{title}</strong>
            <p>
              {wards.find((w) => w.id === ward)?.name} · {shortDate(date)} ·{" "}
              {target} trees planned
            </p>
            <p>Participants · {participants.join(", ") || "Not reported"}</p>
            {capacity && (
              <p>
                Public · {capacity} volunteer places · {meeting}
              </p>
            )}
            {spot && (
              <label className="verified-spot">
                <input type="checkbox" name="verified" required />I inspected{" "}
                {coordinates(spot)} and obtained planting permission. Only I and
                admins can see this drive’s exact spot.
              </label>
            )}
            {boundary && <p>Private boundary · {boundary.name}</p>}
            <div className="notice">
              After approval, the drive name, ward, participant types, dates and
              progress will be public. Leave personal details out of the name.
            </div>
          </>
        )}
        <div className="form-buttons">
          <Button
            variant="ghost"
            type="button"
            onClick={() => (step ? go(step - 1) : close())}
          >
            <ArrowLeft />
            {step ? "Back" : "Cancel"}
          </Button>
          <Button type="submit">
            {busy
              ? "Submitting…"
              : step === 2
                ? "Submit for approval"
                : "Continue"}
            <ArrowRight />
          </Button>
        </div>
      </fieldset>
    </form>
  );
}

export function Update({
  drive,
  save,
  busy,
  today,
  admin,
}: {
  drive: Drive;
  save: Save;
  busy: boolean;
  today: string;
  admin: boolean;
}) {
  const [participants, setGroups] = useState<string[]>(
    drive.participants ?? [],
  );
  const [editing, edit] = useState(false);
  const [status, choose] = useState("");
  const [inspected, count] = useState("");
  const planted = drive.status === "planted";
  const previous = drive.surveys.at(-1);
  const minDate = previous
    ? new Date(Date.parse(previous.checked_on) + 86400000)
        .toISOString()
        .slice(0, 10)
    : drive.planted_on;
  const action = admin
    ? "Approve drive"
    : planted
      ? "Record survival"
      : "Update status";
  if (!admin && drive.status === "cancelled") return null;
  if (!admin && planted && minDate && minDate > today)
    return <p>Another report can be added from {shortDate(minDate)}</p>;
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    const path = "/drives/" + drive.id;
    const revision = drive.revision;
    if (admin)
      void save(
        "/admin" + path + "/approve",
        { revision },
        "Approved. This drive is now public.",
      );
    else if (planted)
      void save(
        path + "/survival",
        {
          revision,
          checked_on: fields.get("date"),
          inspected: Number(inspected),
          living: Number(fields.get("living")),
          ...Object.fromEntries(
            ["height_m", "canopy_m", "health", "care", "replacements"]
              .filter((k) => fields.get(k))
              .map((k) => [k, fields.get(k)]),
          ),
        },
        "Survival check saved.",
      );
    else
      void save(
        path,
        {
          revision,
          status,
          ...(status === "planted"
            ? {
                participants,
                planted_on: fields.get("date"),
                planted: Number(fields.get("count")),
              }
            : {}),
        },
        "Status updated.",
        "PATCH",
      );
  }
  if (!editing)
    return (
      <Button disabled={busy} onClick={() => edit(true)}>
        {admin && <ShieldCheck />}
        {action}
      </Button>
    );
  return (
    <form onSubmit={submit}>
      <fieldset disabled={busy}>
        {admin ? (
          <p>Publish this drive and its progress on the public map?</p>
        ) : planted ? (
          <>
            <label>
              Check date
              <input
                required
                type="date"
                name="date"
                min={minDate}
                max={today}
              />
            </label>
            <label>
              Original trees inspected
              <input
                required
                type="number"
                min="1"
                max={drive.planted}
                value={inspected}
                onChange={(e) => count(e.target.value)}
              />
            </label>
            <label>
              Original trees alive
              <input
                required
                type="number"
                min="0"
                max={inspected || drive.planted}
                name="living"
              />
            </label>
            <details>
              <summary>Growth and maintenance (optional)</summary>
              <p>
                Report averages for the living original trees inspected. These
                notes will be public.
              </p>
              <label>
                Average height (m)
                <input
                  type="number"
                  min=".01"
                  max="120"
                  step=".01"
                  name="height_m"
                />
              </label>
              <label>
                Average crown width (m)
                <input
                  type="number"
                  min=".01"
                  max="150"
                  step=".01"
                  name="canopy_m"
                />
              </label>
              <label>
                Health
                <select name="health">
                  <option value="">Unreported</option>
                  <option>Healthy</option>
                  <option>Mixed</option>
                  <option>Struggling</option>
                </select>
              </label>
              <label>
                New replacements since last check
                <input
                  type="number"
                  min="0"
                  max="10000000"
                  name="replacements"
                />
              </label>
              <label>
                Maintenance notes
                <input name="care" maxLength={200} />
              </label>
            </details>
            <p>
              Exclude replacements. Only a full check gives a survival rate.
            </p>
          </>
        ) : (
          <>
            <label>
              New status
              <select
                required
                value={status}
                onChange={(e) => choose(e.target.value)}
              >
                <option value="">Choose status</option>
                {drive.status === "planned" && (
                  <option value="in_progress">{statuses.in_progress}</option>
                )}
                <option value="planted">Planted</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </label>
            {status === "planted" && (
              <>
                <Participants
                  participants={participants}
                  setGroups={setGroups}
                  label="Who took part?"
                />
                <label>
                  Planting date
                  <input required name="date" type="date" max={today} />
                </label>
                <label>
                  Trees planted
                  <input
                    required
                    name="count"
                    type="number"
                    min="1"
                    max="10000000"
                  />
                </label>
              </>
            )}
            {(status === "cancelled" || status === "planted") && (
              <p>This status is final.</p>
            )}
          </>
        )}
        <div className="form-buttons">
          <Button type="button" variant="ghost" onClick={() => edit(false)}>
            Cancel
          </Button>
          <Button type="submit">
            {busy ? "Saving…" : admin ? "Confirm approval" : "Save"}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
