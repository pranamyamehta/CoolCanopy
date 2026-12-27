import type { DriveSpot } from "./SurveySpots";
import { WardCoverage, type Publication } from "./WardCoverage";
import { Explore } from "./Explore";

import type { Session } from "./driveApi";
import Account from "./Account";
import {
  useCallback,
  useState,
  useEffect,
  useRef,
  lazy,
  Suspense,
} from "react";
import {
  Map as MapIcon,
  Sprout,
  Trees,
  ChartLine,
  ChartNoAxesColumn,
  MapPin,
  Moon,
  Sun,
  Thermometer,
  Leaf,
  Info,
  X,
  RefreshCw,
} from "lucide-react";
import { Button } from "./components/ui/button";

const DrivesPage = lazy(() => import("./DrivesPage"));
const Insights = lazy(() => import("./Insights"));
type City = { name: string; id: string; timezone: string };
async function get(path: string, signal: AbortSignal) {
  const response = await fetch("/api/v1/cities" + path, {
    signal,
    cache: "no-store",
  });
  if (!response.ok) throw Error("Request failed");
  return response.json();
}

export default function App() {
  const [dark, setDark] = useState(() => localStorage.theme === "dark");
  const [session, update] = useState<Session | null>(null);
  const account = useRef<() => void>(null);
  const [register, setRegister] = useState(false);
  const [driveSpot, setDriveSpot] = useState<DriveSpot>();
  const [driveArea, setDriveArea] = useState("");
  const [cities, setCities] = useState<City[]>([]);
  const query = new URLSearchParams(location.search);
  const [page, setPage] = useState(() =>
    ["plant", "coverage", "drives", "insights"].includes(
      query.get("view") ?? "",
    )
      ? query.get("view")!
      : "home",
  );
  const [selected, setSelected] = useState(query.get("city") ?? "");
  const [heat, setHeat] = useState(query.get("layer") !== "ndvi");
  const [attempt, retry] = useState(0);
  const [period, setPeriod] = useState(
    page === "plant" ? "current" : (query.get("period") ?? "current"),
  );
  const [visit, bump] = useState(0);
  function navigate(view: string, area = "", start = false, spot?: DriveSpot) {
    setDriveSpot(spot);
    setRegister(start);
    setDriveArea(area);
    window.scrollTo(0, 0);
    const u = new URL(location.href);
    for (const key of ["ward", "compare", "area", "status", "from", "to"])
      u.searchParams.delete(key);
    history.replaceState(null, "", u);
    if (view === "plant") setPeriod("current");
    setPage(view);
    bump((n) => n + 1);
  }
  useEffect(() => {
    const url = new URL(location.href);
    for (const [key, value] of Object.entries({
      view: page === "home" ? "" : page,
      city: selected,
      period: period === "current" ? "" : period,
      layer: heat ? "" : "ndvi",
    })) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    history.replaceState(null, "", url);
  }, [page, selected, period, heat]);
  const [publication, setPublication] = useState<Publication | null>(null);
  const [status, setStatus] = useState<"loading" | "error" | "empty" | "ready">(
    "loading",
  );
  const cache = useRef(new Map<string, Publication>());
  const info = useRef<HTMLDialogElement>(null);
  const loadPublication = useCallback(
    async (
      { id, name }: Pick<City, "id" | "name">,
      signal: AbortSignal,
      replacing?: string,
    ) => {
      const base = "/" + encodeURIComponent(id);
      const result = await get(base + "/layers", signal);
      if (signal.aborted) return;
      if (replacing && (!result.layers.length || result.release === replacing))
        throw Error("No newer release available");
      if (!result.layers.length) {
        setStatus("empty");
        return;
      }
      if (!result.periods?.includes("current"))
        throw Error("Missing latest data");
      if (!result.periods.includes(period)) {
        setPeriod("current");
        return;
      }
      const key = JSON.stringify([id, result.release, period]);
      const cached = !replacing && cache.current.get(key);
      if (cached) {
        setPublication({ ...cached, stale: result.stale });
        setStatus("ready");
        return;
      }
      let municipality;
      let hotspotIds: string[] = [];
      const wards: Publication["wards"] = [];
      let windowDates: Publication["window"];
      while (true) {
        const page = await get(
          base +
            "/areas?period=" +
            encodeURIComponent(period) +
            "&limit=500&offset=" +
            wards.length,
          signal,
        );
        if (signal.aborted) return;
        if (
          page.release !== result.release ||
          !page.items.length ||
          (page.period && page.period !== period)
        )
          throw Error("Incomplete release");
        windowDates = page.window;
        municipality = page.municipality;
        hotspotIds = page.hotspot_ids ?? [];
        wards.push(...page.items);
        if (wards.length >= page.total) break;
      }
      if (new Set(wards.map((w) => w.id)).size !== wards.length)
        throw Error("Duplicate wards");
      const snapshot: Publication = {
        ...result,
        period,
        cityId: id,
        wards,
        window: windowDates,
        municipality,
        hotspotIds,
        base: "/api/v1/cities" + base,
        city: name,
      };
      if (replacing) cache.current.clear();
      if (cache.current.size >= 10)
        cache.current.delete(cache.current.keys().next().value!);
      cache.current.set(key, snapshot);
      setPublication(snapshot);
      setStatus("ready");
    },
    [period],
  );
  const refreshRelease = useCallback(
    async (signal: AbortSignal) => {
      if (!publication || publication.period !== period)
        throw Error("Period changed");
      await loadPublication(
        { id: publication.cityId, name: publication.city },
        signal,
        publication.release,
      );
    },
    [publication, period, loadPublication],
  );
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      if (!cache.current.size) setStatus("loading");
      const list: City[] = await get("", signal);
      if (signal.aborted) return;
      setCities(list);
      await loadPublication(
        list.find((c) => c.id === selected) ?? list[0],
        signal,
      );
    }
    load().catch(() => {
      if (!signal.aborted) setStatus("error");
    });
    return () => controller.abort();
  }, [selected, attempt, loadPublication]);
  const city = cities.find((c) => c.id === selected) ?? cities[0];
  const title = {
    loading: "Checking map data…",
    error: "Couldn’t reach the map service",
    empty: heat ? "No temperature data yet" : "No green cover data yet",
    ready: "Data quality",
  }[status];
  return (
    <div className={dark ? "night" : ""}>
      <header className="mast">
        <button className="wordmark" onClick={() => navigate("home")}>
          <img src="/canopy.svg" alt="" />
          CoolCanopy
        </button>
        <nav aria-label="Main">
          {(
            [
              ["home", "Explore", MapIcon],
              ["plant", "Where to plant", Sprout],
              ["drives", "Drives", Trees],
              ["insights", "Insights", ChartLine],
              ["coverage", "Data quality", ChartNoAxesColumn],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              aria-current={page === id ? "page" : undefined}
              key={id}
              onClick={() => navigate(id)}
            >
              <Icon />
              {label}
            </button>
          ))}
        </nav>
        {cities.length > 0 && (
          <div className="city">
            <MapPin className="max-[380px]:hidden" size={16} />
            {cities.length === 1 ? (
              cities[0].name
            ) : (
              <select
                aria-label="City"
                value={selected || cities[0].id}
                onChange={(e) => {
                  navigate("home");
                  cache.current.clear();
                  setPublication(null);
                  setStatus("loading");
                  setSelected(e.target.value);
                  setPeriod("current");
                }}
              >
                {cities.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
        <Button
          variant="ghost"
          className="mode"
          aria-label={dark ? "Use light mode" : "Use dark mode"}
          onClick={() => {
            localStorage.theme = dark ? "light" : "dark";
            setDark(!dark);
          }}
        >
          {dark ? <Sun /> : <Moon />}
        </Button>
        <Account ref={account} session={session} update={update} />
      </header>
      {page === "insights" && city ? (
        <Suspense
          fallback={
            <main
              role="status"
              className="skeleton"
              aria-label="Loading insights"
            />
          }
        >
          <Insights
            onDrives={() => navigate("drives")}
            key={city.id}
            city={city.name}
            base={"/api/v1/cities/" + encodeURIComponent(city.id)}
          />
        </Suspense>
      ) : page === "drives" && city ? (
        <Suspense
          fallback={
            <main
              role="status"
              className="skeleton"
              aria-label="Loading drives"
            />
          }
        >
          <DrivesPage
            key={visit}
            base={"/api/v1/cities/" + encodeURIComponent(city.id)}
            city={city}
            initialArea={driveArea}
            initialSpot={driveSpot}
            register={register}
            session={session}
            signIn={() => account.current?.()}
            expire={() => update(null)}
          />
        </Suspense>
      ) : status === "ready" &&
        publication &&
        publication.municipality &&
        page !== "coverage" ? (
        <main>
          <Explore
            session={session}
            signIn={() => account.current?.()}
            key={visit}
            data={publication}
            requestedPeriod={period}
            refreshRelease={refreshRelease}
            heat={heat}
            setHeat={setHeat}
            changePeriod={setPeriod}
            ranked={page === "plant"}
            navigate={navigate}
            about={() => info.current?.showModal()}
          />
        </main>
      ) : (
        <main className="other relative isolate flex flex-col items-center justify-between gap-6 py-6 px-3">
          <div
            role="group"
            aria-label="Map layer"
            className="panel flex p-1 rounded-full"
          >
            <Button
              aria-pressed={heat}
              variant={heat ? "primary" : "ghost"}
              onClick={() => setHeat(true)}
            >
              <Thermometer />
              Heat
            </Button>
            <Button
              aria-pressed={!heat}
              variant={!heat ? "primary" : "ghost"}
              onClick={() => setHeat(false)}
            >
              <Leaf />
              Green cover
            </Button>
          </div>
          {status === "ready" && publication ? (
            <WardCoverage
              data={publication}
              period={publication.period}
              changePeriod={setPeriod}
              heat={heat}
            />
          ) : (
            <section className="text-center px-3">
              {status === "loading" && (
                <div className="skeleton" aria-hidden="true" />
              )}
              {status !== "loading" && (
                <img src="/grove.svg" className="w-56 mx-auto mb-4" alt="" />
              )}
              <div role="status">
                <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
                  {title}
                </h1>
              </div>
              {status === "empty" && (
                <p className="mt-2">
                  {heat ? "Ground surface temperature" : "Green cover"} will
                  appear here
                  <br />
                  once the data is verified.
                </p>
              )}
              {status !== "loading" && (
                <Button
                  className="mt-6"
                  onClick={() => {
                    setStatus("loading");
                    retry(attempt + 1);
                  }}
                >
                  <RefreshCw />
                  {status === "error" ? "Try again" : "Check for updates"}
                </Button>
              )}
            </section>
          )}
          <Button
            className="panel self-end sm:mr-4"
            variant="ghost"
            onClick={() => info.current?.showModal()}
          >
            <Info />
            About the layers
          </Button>
        </main>
      )}
      <dialog
        ref={info}
        aria-labelledby="about"
        className="m-auto p-6 max-w-sm rounded-2xl backdrop:bg-black/40"
      >
        <Button
          className="float-right"
          variant="ghost"
          aria-label="Close"
          onClick={() => info.current?.close()}
        >
          <X />
        </Button>
        <h2 id="about" className="font-bold text-xl mb-5">
          About the layers
        </h2>
        {status === "ready" && publication?.municipality && (
          <>
            <strong>Hotspots</strong>
            <p className="mb-4">
              {publication.hotspotIds.length} of {publication.wards.length}{" "}
              wards qualify this period. We rank wards by average ground surface
              temperature, take the hottest 10% and round the number of wards
              up. All wards tied at the cutoff qualify. We compare temperatures
              before rounding them for display.
            </p>
            <strong>Ward averages</strong>
            <p className="mb-4">
              The scale spans ward averages for the selected period. Dark
              outlines on the heat map mark hotspots. Dashed edges mean partial
              data.{" "}
              {publication?.period === "current"
                ? "Gaps in the last 90 days use valid observations up to a year old. Use the clock to show older pixels. Tap a ward on the map for the pixel date."
                : "Each season uses the median at each pixel."}
            </p>
          </>
        )}
        <strong>Heat</strong>
        <p className="mb-4">
          Satellites measure ground surface temperature in °C. The air can feel
          different.
        </p>
        <strong>Green cover</strong>
        <p>
          NDVI measures how green vegetation looks to a satellite. It does not
          measure the percentage of tree cover.
        </p>
        {publication?.sources?.map((src) => (
          <a
            className="block underline mt-2 text-sm"
            key={src.url}
            href={src.url}
          >
            {src.licence} · {src.collection}
          </a>
        ))}
        {publication && (
          <a
            className="block underline mt-2 text-sm"
            href={publication.base + "/sources"}
          >
            Sources and licences
          </a>
        )}
      </dialog>
    </div>
  );
}
