import { useEffect, useState, type FormEvent } from "react";
import { type Session, type Drive, request } from "./driveApi";
import { directions, coordinates } from "./SurveySpots";
import type { Location } from "./WardTools";
import "./field.css";

type Role = "mine" | "admin" | "public" | "new";
type Member = {
  id: string;
  drive: string;
  name: string;
  minutes: number | null;
  organiser: boolean;
  title: string;
  date: string;
  status: string;
};
type Evidence = {
  id: string;
  stage: string;
  uploaded: string;
  lat: number;
  lon: number;
  accuracy: number;
  decision?: string;
};
type DriveRef = Pick<Drive, "id" | "title">;

function useData<T>(url: string, token: string | undefined, version: number) {
  const [state, set] = useState<{
    url: string;
    token?: string;
    data?: T;
    error?: boolean;
  }>();
  useEffect(() => {
    if (!url) return;
    const ctrl = new AbortController();
    request<T>(url, token, { signal: ctrl.signal })
      .then((data) => {
        if (!ctrl.signal.aborted) set({ url, token, data });
      })
      .catch(() => {
        if (!ctrl.signal.aborted) set({ url, token, error: true });
      });
    return () => ctrl.abort();
  }, [url, token, version]);
  return state?.url === url && state.token === token ? state : undefined;
}
function useActions() {
  const [version, update] = useState(0);
  const [message, set] = useState("");
  const [busy, wait] = useState(false);
  async function run(action: () => Promise<unknown>, success: string) {
    wait(true);
    set("");
    try {
      await action();
      update((v) => v + 1);
      set(success);
    } catch (e) {
      set((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return { version, run, busy, message };
}
export function useParticipation(
  base: string,
  session: Session | null,
  role: Role,
) {
  const actions = useActions();
  const { version } = actions;
  const people = useData<Member[]>(
    session && role !== "new" ? base + "/me/volunteers" : "",
    session?.token,
    version,
  );
  const counts = useData<Record<string, number>>(
    role === "public" ? base + "/volunteers" : "",
    undefined,
    version,
  );
  const locations = useData<Location[]>(
    role === "mine" || role === "admin"
      ? base + (role === "mine" ? "/me" : "/admin") + "/suggestions"
      : "",
    session?.token,
    version,
  );
  const evidence = useData<DriveRef[]>(
    role === "admin" ? base + "/admin/evidence" : "",
    session?.token,
    version,
  );
  return {
    base,
    session,
    role,
    people,
    counts,
    locations,
    evidence,
    ...actions,
  };
}
type Activity = ReturnType<typeof useParticipation>;
function certificate(m: Member) {
  const paper = document.createElement("section");
  paper.id = "participation-certificate";
  for (const line of [
    "CoolCanopy",
    "Certificate of participation",
    m.name,
    m.title,
    m.date + " · " + m.minutes + " minutes",
    "Attendance confirmed by the drive organiser",
    "Record " + m.id,
  ]) {
    const p = document.createElement("p");
    p.textContent = line;
    paper.append(p);
  }
  document.body.append(paper);
  try {
    window.print();
  } finally {
    paper.remove();
  }
}

export function Participation({
  activity: a,
  names,
}: {
  activity: Activity;
  names: Map<string, string>;
}) {
  const { locations, people, role, evidence } = a;
  const joined = people?.data?.filter((m) => !m.organiser);
  return (
    <section className="field-tools involvement">
      {role === "mine" && joined?.length ? (
        <details>
          <summary>
            My volunteering · {joined.length} drives ·{" "}
            {joined.reduce((total, m) => total + (m.minutes || 0), 0)} min
            confirmed
          </summary>
          {joined.map((m) => (
            <article key={m.id}>
              <strong>{m.title}</strong> · {m.date} · {m.status} <br />
              {m.minutes ? (
                <button onClick={() => certificate(m)}>
                  Print certificate · {m.minutes} minutes
                </button>
              ) : (
                "Attendance unconfirmed"
              )}
            </article>
          ))}
        </details>
      ) : null}
      {locations?.data?.length ? (
        <details>
          <summary>
            {role === "mine" ? "My locations" : "Location reviews"} ·{" "}
            {locations.data.length}
          </summary>
          {locations.data
            .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon))
            .map((p) => (
              <article key={p.id}>
                <b>
                  {p.kind} · {names.get(p.area_id)}
                </b>{" "}
                · {p.status}
                <p>
                  {p.ownership} · Water {p.water}{" "}
                  {p.area_m2 && " · " + p.area_m2 + " m²"}
                </p>
                <p>{p.notes}</p>
                <a href={directions(p)} target="_blank" rel="noreferrer">
                  {coordinates(p)} ↗
                </a>
                {a.session && (
                  <Photos
                    base={a.base}
                    drive={{ id: "place-" + p.id, title: p.kind }}
                    session={a.session}
                    admin={role === "admin"}
                  />
                )}
                {role === "admin" && (
                  <div>
                    {(p.status === "pending"
                      ? ["inspected", "rejected"]
                      : p.status === "inspected"
                        ? ["approved", "rejected"]
                        : ["rejected"]
                    ).map((status) => (
                      <button
                        key={status}
                        disabled={a.busy}
                        onClick={() => {
                          if (
                            window.confirm(
                              status === "approved"
                                ? "Permission and safety confirmed? This publishes the pin."
                                : status === "inspected"
                                  ? "Has an on-site inspection been completed?"
                                  : "Remove this suggestion from consideration?",
                            )
                          )
                            void a.run(
                              () =>
                                request(
                                  a.base + "/admin/suggestions/" + p.id,
                                  a.session?.token,
                                  {
                                    method: "POST",
                                    body: JSON.stringify({ status }),
                                  },
                                ),
                              "Location " + status,
                            );
                        }}
                      >
                        {status === "inspected"
                          ? "Confirm inspection"
                          : status === "approved"
                            ? "Approve & publish"
                            : "Reject"}
                      </button>
                    ))}
                  </div>
                )}
              </article>
            ))}
        </details>
      ) : null}
      {role === "admin" && a.session && evidence?.data?.length ? (
        <details>
          <summary>Photo reviews · approved drives</summary>
          {evidence.data.map((d) => (
            <article key={d.id}>
              <b>{d.title}</b>
              <Photos base={a.base} drive={d} session={a.session!} admin />
            </article>
          ))}
        </details>
      ) : null}
      {[locations, people, evidence, a.counts].some((d) => d?.error) && (
        <p role="alert">
          Some community records could not load. Refresh to retry.
        </p>
      )}
      {a.message && <p role="status">{a.message}</p>}
    </section>
  );
}
export function Volunteer({
  activity: a,
  drive: d,
  today,
  signIn,
}: {
  activity: Activity;
  drive: Drive;
  today: string;
  signIn: () => void;
}) {
  const members = a.people?.data?.filter((m) => m.drive === d.id);
  const path = a.base + "/drives/" + d.id;
  const post = (route: string, body: object, message: string) =>
    a.run(
      () =>
        request(path + route, a.session?.token, {
          method: "POST",
          body: JSON.stringify(body),
        }),
      message,
    );
  if (!d.capacity) return null;
  const open = d.status === "planned" && d.planned_on >= today;
  const available = a.counts?.data
    ? d.capacity - (a.counts.data[d.id] || 0)
    : null;
  return (
    <section className="field-tools">
      <b>
        {available === null
          ? d.capacity + " volunteer places"
          : available + " of " + d.capacity + " places left"}
      </b>
      {d.meeting && <p>Meet · {d.meeting}</p>}
      {a.role === "public" &&
        open &&
        (!a.session ? (
          <button onClick={signIn}>Sign in to volunteer</button>
        ) : members?.some((m) => !m.organiser) ? (
          <button
            disabled={a.busy}
            onClick={() => post("/leave", {}, "Registration removed")}
          >
            Leave drive
          </button>
        ) : (
          available !== null &&
          available > 0 &&
          members && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void post(
                  "/join",
                  { name: new FormData(e.currentTarget).get("name") },
                  "You joined the drive",
                );
              }}
            >
              <label>
                Name for organiser and certificate
                <input name="name" required maxLength={60} />
              </label>
              <button disabled={a.busy}>Join drive</button>
            </form>
          )
        ))}
      {a.role === "mine" && (
        <details>
          <summary>Volunteer register · {members?.length ?? "…"}</summary>
          {members?.map((m) => (
            <article key={m.id}>
              {m.name}{" "}
              {m.minutes
                ? m.minutes + " min"
                : d.status === "planted" && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const minutes = Number(
                          new FormData(e.currentTarget).get("minutes"),
                        );
                        if (
                          confirm(
                            "Confirm " +
                              minutes +
                              " minutes for " +
                              m.name +
                              "? This issues a certificate.",
                          )
                        )
                          void post(
                            "/attendance/" + m.id,
                            { minutes },
                            "Attendance confirmed",
                          );
                      }}
                    >
                      <label>
                        Minutes volunteered
                        <input
                          type="number"
                          min="1"
                          max="1440"
                          required
                          name="minutes"
                        />
                      </label>
                      <button disabled={a.busy}>Confirm attendance</button>
                    </form>
                  )}
            </article>
          ))}
        </details>
      )}
    </section>
  );
}

function PrivateImage({ url, session }: { url: string; session: Session }) {
  const [src, set] = useState("");
  useEffect(() => {
    const ctrl = new AbortController();
    let object = "";
    fetch(url, {
      headers: { Authorization: "Bearer " + session.token },
      signal: ctrl.signal,
      cache: "no-store",
    })
      .then((r) => {
        if (!r.ok) throw Error();
        return r.blob();
      })
      .then((blob) => {
        if (!ctrl.signal.aborted) {
          object = URL.createObjectURL(blob);
          set(object);
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted) set("error");
      });
    return () => {
      ctrl.abort();
      URL.revokeObjectURL(object);
    };
  }, [url, session.token]);
  return src === "error" ? (
    <p>Photo unavailable</p>
  ) : src ? (
    <img alt="Private drive evidence" src={src} />
  ) : null;
}

async function jpeg(file: File) {
  if (
    !file ||
    file.size > 12000000 ||
    !["image/png", "image/jpeg", "image/webp"].includes(file.type)
  )
    throw Error("Choose a JPEG, WebP or PNG under 12 MB.");
  const image = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 1000 / Math.max(image.width, image.height));
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob ? resolve(blob) : reject(Error("Could not prepare image")),
      "image/jpeg",
      0.77,
    ),
  );
}
export function Photos({
  base,
  drive,
  session,
  admin,
}: {
  base: string;
  drive: DriveRef;
  session: Session;
  admin: boolean;
}) {
  const [open, toggle] = useState(false);
  const { run, version, busy, message } = useActions();
  const path = "/evidence/" + drive.id + "/photos";
  const photos = useData<Evidence[]>(
    open ? base + path : "",
    session.token,
    version,
  );
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget,
      fields = new FormData(form);
    void run(async () => {
      if (!navigator.geolocation) throw Error("Use HTTPS and enable location.");
      const body = await jpeg(fields.get("photo") as File);
      const pos = await new Promise<GeolocationPosition>((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(
          resolve,
          () => reject(Error("Allow location access at the planting site.")),
          { enableHighAccuracy: true, timeout: 15000 },
        ),
      );
      const r = await fetch(base + path + "?stage=" + fields.get("stage"), {
        method: "POST",
        body,
        headers: {
          Authorization: "Bearer " + session.token,
          "X-Lat": String(pos.coords.latitude),
          "X-Lon": String(pos.coords.longitude),
          "X-Accuracy": String(pos.coords.accuracy),
        },
      });
      if (!r.ok) throw Error((await r.json()).detail || "Upload failed");
      form.reset();
    }, "Photo sent for review");
  }
  return (
    <details
      className="field-tools"
      onToggle={(e) => toggle(e.currentTarget.open)}
    >
      <summary>
        {drive.id.startsWith("place-")
          ? "Private location photos"
          : "Private drive photos"}
      </summary>
      {open && (
        <>
          {!admin && (
            <form onSubmit={submit}>
              <p>
                Upload on site. Only you and admins see the image, device
                location and upload time. Avoid faces and personal details.
              </p>
              <label>
                Stage
                <select name="stage">
                  {(drive.id.startsWith("place-")
                    ? ["Before"]
                    : ["Before", "During", "After", "Survival"]
                  ).map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
              <input
                type="file"
                capture="environment"
                name="photo"
                required
                accept="image/jpeg,image/png,image/webp"
                aria-label="Drive photograph"
              />
              <button disabled={busy}>
                {busy ? "Saving…" : "Share location & upload"}
              </button>
            </form>
          )}
          {message && <p role="status">{message}</p>}
          {photos?.error && <p>Couldn’t load evidence</p>}
          {photos?.data?.length === 0 && <p>No photos submitted</p>}
          {photos?.data?.map((p) => (
            <article key={p.id}>
              <b>
                {p.stage} · {p.decision || "Pending review"}
              </b>
              <PrivateImage url={base + path + "/" + p.id} session={session} />
              <p>
                Uploaded {new Date(p.uploaded).toLocaleString()} ·{" "}
                {coordinates(p)} ±{Math.ceil(p.accuracy)} m
              </p>
              {admin &&
                ["accepted", "flagged"].map((decision) => (
                  <button
                    key={decision}
                    disabled={busy}
                    onClick={() =>
                      run(
                        () =>
                          request(
                            base +
                              "/admin" +
                              path +
                              "/" +
                              p.id +
                              "?decision=" +
                              decision,
                            session.token,
                            { method: "POST" },
                          ),
                        "Review saved",
                      )
                    }
                  >
                    {decision === "accepted" ? "Accept" : "Flag"}
                  </button>
                ))}
            </article>
          ))}
        </>
      )}
    </details>
  );
}
