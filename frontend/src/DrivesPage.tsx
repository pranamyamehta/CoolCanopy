import {
  Participation,
  Photos,
  Volunteer,
  useParticipation,
} from "./Participation";
import { coordinates, directions, type DriveSpot } from "./SurveySpots";
import { Temperature } from "./Temperature";
import { useState, useEffect, useRef } from "react";
import {
  CalendarDays,
  MapPin,
  Plus,
  Sprout,
  Trees,
  UserRound,
  ShieldCheck,
  RefreshCw,
} from "lucide-react";
import { Button } from "./components/ui/button";
import {
  request,
  RequestError,
  statuses,
  useList,
  type Drive,
  type Session,
} from "./driveApi";
import { Register, Update, WardSelect, type Save } from "./DriveForms";
import { shortDate } from "./wardMetrics";
import type { Ward } from "./WardCoverage";
import "./drives.css";

type Tab = "public" | "mine" | "admin" | "new";
type Props = {
  base: string;
  city: { name: string; timezone: string };
  session: Session | null;
  initialArea: string;
  initialSpot?: DriveSpot;
  register: boolean;
  signIn: () => void;
  expire: () => void;
};
function Report({ drive, base }: { drive: Drive; base: string }) {
  const [open, toggle] = useState(false);
  const last = drive.surveys.at(-1);
  return (
    <>
      {drive.planted_on && (
        <strong>
          {drive.planted} planted · {shortDate(drive.planted_on)}
        </strong>
      )}
      {last && (
        <p className="check-result">
          {last.survival_percent == null
            ? "Partial check"
            : last.survival_percent.toFixed(1) + "% survival"}{" "}
          · {last.living} of {last.inspected} alive
        </p>
      )}
      {(last || drive.approved) && (
        <details onToggle={(e) => toggle(e.currentTarget.open)}>
          <summary>Drive report</summary>
          {drive.planted_on && (
            <details>
              <summary>Monitoring milestones</summary>
              {[6, 12, 36, 60].map((months) => {
                const day = new Date(drive.planted_on + "T00:00:00Z");
                const target = new Date(
                  Date.UTC(
                    day.getUTCFullYear(),
                    day.getUTCMonth() + months + 1,
                    0,
                  ),
                );
                target.setUTCDate(
                  Math.min(target.getUTCDate(), day.getUTCDate()),
                );
                const iso = target.toISOString().slice(0, 10);
                const check = drive.surveys.find(
                  (s) => s.checked_on >= iso && s.survival_percent !== null,
                );
                return (
                  <p key={months}>
                    {months === 6 ? "6 months" : months / 12 + " yr"} ·{" "}
                    {shortDate(iso)} ·{" "}
                    {check
                      ? "Full survey " + shortDate(check.checked_on)
                      : "No later full check"}
                  </p>
                );
              })}
            </details>
          )}
          {drive.surveys.map((s) => (
            <p key={s.checked_on}>
              {shortDate(s.checked_on)} · {s.living} of {s.inspected} alive ·{" "}
              {s.survival_percent == null
                ? "Partial check"
                : s.survival_percent.toFixed(1) + "%"}
              {" · " + (s.inspected - s.living) + " dead among inspected"}
              {s.health && " · " + s.health}
              {s.height_m && " · Height " + s.height_m + " m"}
              {s.canopy_m && " · Crown " + s.canopy_m + " m"}
              {s.replacements != null && " · Replacements " + s.replacements}
              {s.care && " · " + s.care}
            </p>
          ))}
          {drive.approved && (
            <>
              <h3>Ground surface temperature</h3>
              {open && (
                <Temperature
                  url={base + "/drives/" + drive.id + "/temperature"}
                />
              )}
            </>
          )}
        </details>
      )}
    </>
  );
}

export default function DrivesPage(props: Props) {
  const { base, city, session, signIn, initialArea } = props;
  const [expired, setExpired] = useState(false);
  const [spot, setSpot] = useState(props.initialSpot);
  const [tab, select] = useState<Tab>(props.register ? "new" : "public");
  const [notice, say] = useState("");
  useEffect(() => {
    if (!session) say("");
    else setExpired(false);
  }, [session]);
  const areas = useList<Ward>(base + "/areas");
  const wards = areas.items
    ?.slice()
    .sort((a, b) => a.name.localeCompare(b.name));
  const active = tab === "admin" && !session?.admin ? "public" : tab;
  function change(t: Tab, msg = "") {
    if (t !== "new") setSpot(undefined);
    select(t);
    say(msg);
    window.scrollTo(0, 0);
  }
  return (
    <main className="drives-page">
      <div className="drives-wrap">
        <header className="drives-hero">
          <div>
            <span>
              <Trees size={18} />
              {city.name}
            </span>
            <h1>Planting drives</h1>
            <p>Follow local planting and survival checks.</p>
          </div>
          {active !== "new" && (
            <Button onClick={() => change("new")}>
              <Plus />
              Register a drive
            </Button>
          )}
        </header>
        <nav aria-label="Drive views">
          <button
            aria-pressed={active === "public"}
            onClick={() => change("public")}
          >
            <Sprout />
            Community
          </button>
          <button
            aria-pressed={active === "mine"}
            onClick={() => change("mine")}
          >
            <UserRound />
            My drives
          </button>
          {session?.admin && (
            <button
              aria-pressed={active === "admin"}
              onClick={() => change("admin")}
            >
              <ShieldCheck />
              Approvals
            </button>
          )}
        </nav>
        {notice && session && (
          <p className="notice" role="status">
            {notice}
          </p>
        )}
        {!session && active !== "public" ? (
          <div className="drive-card empty">
            <UserRound />
            <h2>{active === "mine" ? "My drives" : "Register a drive"}</h2>
            <p>
              {expired
                ? "Your session expired. Sign in again."
                : "Sign in with Google to manage your drives."}
            </p>
            <Button onClick={signIn}>Sign in with Google</Button>
          </div>
        ) : areas.error ? (
          <Button onClick={areas.reload}>Reload wards</Button>
        ) : !wards ? (
          <Loading />
        ) : (
          <DriveView
            key={active}
            {...props}
            initialSpot={spot}
            expire={() => {
              setExpired(true);
              props.expire();
            }}
            tab={active}
            wards={wards}
            change={change}
            initialArea={initialArea}
          />
        )}
      </div>
    </main>
  );
}

function Loading() {
  return <div className="skeleton" role="status" aria-label="Loading drives" />;
}

function DriveView({
  base,
  city,
  session,
  signIn,
  expire,
  initialArea,
  initialSpot,
  tab,
  wards,
  change,
}: Props & {
  tab: Tab;
  wards: Ward[];
  change: (t: Tab, message?: string) => void;
}) {
  const activity = useParticipation(base, session, tab);
  const params = new URLSearchParams(location.search);
  const areaParam = params.get("area");
  const statusParam = params.get("status") ?? "";
  const dateParam = (key: string) => {
    const value = params.get(key) ?? "";
    return /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      Number.isFinite(Date.parse(value))
      ? value
      : "";
  };
  const [area, setArea] = useState(
    initialArea || (wards.some((w) => w.id === areaParam) ? areaParam! : ""),
  );
  const [status, setStatus] = useState(
    Object.hasOwn(statuses, statusParam) ? statusParam : "",
  );
  const [from, setFrom] = useState(() => dateParam("from"));
  const [to, setTo] = useState(() => dateParam("to"));
  useEffect(() => {
    const url = new URL(location.href);
    for (const [key, value] of Object.entries({ area, status, from, to })) {
      if (tab === "public" && value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    history.replaceState(null, "", url);
  }, [tab, area, status, from, to]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [limit, show] = useState(12);
  const path =
    tab === "mine"
      ? "/me/drives"
      : tab === "admin"
        ? "/admin/drives"
        : "/drives";
  const list = useList<Drive>(
    tab === "new" ? "" : base + path,
    tab === "public" ? undefined : session?.token,
  );
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => () => ctrl.current?.abort(), []);
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: city.timezone,
  }).format(new Date());
  const save: Save = async (path, body, notice, method = "POST") => {
    if (!session || busy) return;
    const controller = new AbortController();
    ctrl.current = controller;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await request(base + path, session.token, {
        method,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (tab === "new") {
        change("mine", notice);
        return;
      }
      setMessage(notice);
      list.reload();
    } catch (e) {
      if (controller.signal.aborted) return;
      if (e instanceof RequestError && e.status === 401) {
        expire();
        change("mine");
        return;
      }
      setError(
        e instanceof RequestError
          ? e.message
          : "Connection lost. Check My drives before retrying.",
      );
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  const names = new Map(wards.map((w) => [w.id, w.name]));
  const due = list.items?.filter(
    (d) => d.follow_up && d.follow_up.due <= today,
  ).length;
  const visible = list.items
    ?.filter(
      (d) =>
        tab !== "public" ||
        (d.approved &&
          (!area || area === d.area_id) &&
          (!status || status === d.status) &&
          (!from || d.planned_on >= from) &&
          (!to || d.planned_on <= to)),
    )
    .sort(
      (a, b) =>
        (tab === "mine"
          ? (a.follow_up?.due ?? "~").localeCompare(b.follow_up?.due ?? "~")
          : 0) || b.planned_on.localeCompare(a.planned_on),
    );
  if (list.error?.status === 401)
    return (
      <Button
        onClick={() => {
          expire();
          change("mine");
        }}
      >
        Session expired · Sign out
      </Button>
    );
  return (
    <>
      {tab === "public" && (
        <div className="drive-filters">
          <WardSelect wards={wards} value={area} change={setArea} all />
          <label>
            Status
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All statuses</option>
              {Object.entries(statuses).map(([id, name]) => (
                <option value={id} key={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Planned from
            <input
              type="date"
              value={from}
              max={to}
              onChange={(e) => setFrom(e.target.value)}
            />
          </label>
          <label>
            Planned through
            <input
              type="date"
              value={to}
              min={from}
              onChange={(e) => setTo(e.target.value)}
            />
          </label>
          <button
            onClick={() => {
              setArea("");
              setStatus("");
              setFrom("");
              setTo("");
            }}
          >
            Clear
          </button>
        </div>
      )}
      <Participation activity={activity} names={names} />
      {message && (
        <p role="status" className="notice">
          {message}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {tab === "new" ? (
        <Register
          wards={wards}
          area={area}
          initialSpot={initialSpot}
          save={save}
          close={() => change("public")}
          busy={busy}
        />
      ) : (
        <>
          {tab === "public" && visible?.length ? (
            <p>
              Map markers group approved drives by ward. Exact sites stay
              private.
            </p>
          ) : null}
          {tab === "mine" && !!due && (
            <p className="notice" role="status">
              Checks due · {due}
            </p>
          )}
          <div className="drive-sub">
            <h2>
              {tab === "admin"
                ? "Awaiting approval"
                : tab === "mine"
                  ? "My drives"
                  : "Community reports"}
            </h2>
            <button
              disabled={busy}
              onClick={() => {
                list.reload();
                setError("");
                setMessage("");
              }}
              aria-label="Refresh drives"
            >
              <RefreshCw size={17} />
            </button>
          </div>
          {list.error ? (
            <p role="alert">Couldn’t load drives. Refresh to try again.</p>
          ) : !visible ? (
            <Loading />
          ) : visible.length === 0 ? (
            <div className="drive-card empty">
              <Sprout />
              <h2>
                {tab === "admin"
                  ? "No drives awaiting approval"
                  : tab === "mine"
                    ? "You haven’t registered a drive yet"
                    : list.items?.length
                      ? "No drives match these filters"
                      : "No approved drives yet"}
              </h2>
              {tab !== "admin" && (
                <Button onClick={() => change("new")}>Start a drive</Button>
              )}
            </div>
          ) : (
            <div className="drive-grid">
              {visible.slice(0, limit).map((d) => (
                <article key={d.id} className="drive-card">
                  <header>
                    <span>{statuses[d.status]}</span>
                    {tab !== "public" && (
                      <small>
                        {d.approved ? "Approved" : "Pending approval"}
                      </small>
                    )}
                  </header>
                  <h2>{d.title}</h2>
                  {tab !== "public" && d.candidate && (
                    <a
                      href={directions(d.candidate)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Private spot · {coordinates(d.candidate)}
                    </a>
                  )}
                  <p>
                    <MapPin />
                    {names.get(d.area_id)}
                  </p>
                  <p>
                    <CalendarDays />
                    {shortDate(d.planned_on)} · {d.target} trees planned
                  </p>
                  <p>
                    Participants ·{" "}
                    {d.participants?.join(", ") || "Not reported"}
                  </p>
                  {d.follow_up && (
                    <div className="follow-up">
                      <strong>
                        {d.follow_up.kind} check ·{" "}
                        {d.follow_up.due < today
                          ? "Overdue"
                          : d.follow_up.due === today
                            ? "Due today"
                            : "Due"}{" "}
                        · {shortDate(d.follow_up.due)}
                      </strong>
                      {d.follow_up.interval_days && (
                        <>
                          <p>
                            Full survival check every{" "}
                            {d.follow_up.interval_days} days.
                          </p>
                          <a
                            href={base + "/drives/" + d.id + "/checks.ics"}
                            download
                          >
                            Calendar reminders · {d.id.slice(0, 8)}
                          </a>
                        </>
                      )}
                    </div>
                  )}
                  <Volunteer
                    activity={activity}
                    drive={d}
                    today={today}
                    signIn={signIn}
                  />
                  {session && tab !== "public" && (
                    <Photos
                      base={base}
                      drive={d}
                      session={session}
                      admin={tab === "admin"}
                    />
                  )}
                  <Report drive={d} base={base} />
                  {tab !== "public" && (
                    <Update
                      busy={busy}
                      drive={d}
                      today={today}
                      admin={tab === "admin"}
                      save={save}
                    />
                  )}
                </article>
              ))}
            </div>
          )}
          {visible && visible.length > limit && (
            <Button onClick={() => show(limit + 12)}>Show more</Button>
          )}
        </>
      )}
    </>
  );
}
