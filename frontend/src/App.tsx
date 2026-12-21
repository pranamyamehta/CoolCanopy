import { WardCoverage, type Publication } from "./WardCoverage";
import Account from "./Account";
import { useState, useEffect, useRef } from "react";
import {
  Trees,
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

type City = { name: string; id: string };
async function get(path: string, signal: AbortSignal) {
  const response = await fetch("/api/v1/cities" + path, { signal });
  if (!response.ok) throw Error("Request failed");
  return response.json();
}

export default function App() {
  const [dark, setDark] = useState(() => localStorage.theme === "dark");
  const [cities, setCities] = useState<City[]>([]);
  const [selected, setSelected] = useState("");
  const [heat, setHeat] = useState(true);
  const [attempt, retry] = useState(0);
  const [period, setPeriod] = useState("current");
  const [publication, setPublication] = useState<Publication | null>(null);
  const [status, setStatus] = useState<"loading" | "error" | "empty" | "ready">(
    "loading",
  );
  const info = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      setStatus("loading");
      const list: City[] = await get("", signal);
      if (signal.aborted) return;
      setCities(list);
      const id = selected || list[0].id;
      const base = "/" + encodeURIComponent(id);
      const result = await get(base + "/layers", signal);
      if (signal.aborted) return;
      if (!result.layers.length) {
        setStatus("empty");
        return;
      }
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
        if (page.release !== result.release || !page.items.length)
          throw Error("Incomplete release");
        windowDates = page.window;
        wards.push(...page.items);
        if (wards.length >= page.total) break;
      }
      setPublication({ ...result, wards, window: windowDates });
      setStatus("ready");
    }
    load().catch(() => {
      if (!signal.aborted) setStatus("error");
    });
    return () => controller.abort();
  }, [selected, attempt, period]);
  const title = {
    loading: "Checking map data…",
    error: "Couldn’t reach the map service",
    empty: heat ? "No temperature data yet" : "No green cover data yet",
    ready: "Ward coverage",
  }[status];
  return (
    <div className={dark ? "night" : ""}>
      <header className="flex items-center gap-1 px-2 min-[380px]:gap-2 min-[380px]:px-4 sm:px-9 h-18">
        <span className="brand">
          <Trees size={24} />
        </span>
        <strong className="mr-auto text-base min-[380px]:text-lg sm:text-xl tracking-tight">
          CoolCanopy
        </strong>
        {cities.length > 0 && (
          <div className="flex items-center gap-1 text-sm font-bold">
            <MapPin className="max-[380px]:hidden" size={16} />
            {cities.length === 1 ? (
              cities[0].name
            ) : (
              <select
                aria-label="City"
                value={selected || cities[0].id}
                onChange={(e) => {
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
          className="sm:ml-4 border border-current/15"
          aria-label={dark ? "Use light mode" : "Use dark mode"}
          onClick={() => {
            localStorage.theme = dark ? "light" : "dark";
            setDark(!dark);
          }}
        >
          {dark ? <Sun /> : <Moon />}
        </Button>
        <Account />
      </header>
      <main className="relative isolate flex flex-col items-center justify-between gap-6 py-6 px-3">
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
            period={period}
            changePeriod={setPeriod}
            heat={heat}
          />
        ) : (
          <section className="text-center px-3">
            <img src="/grove.svg" className="w-56 mx-auto mb-4" alt="" />
            <h1
              role="status"
              className="text-2xl sm:text-3xl font-extrabold tracking-tight"
            >
              {title}
            </h1>
            {status === "empty" && (
              <p className="mt-2">
                {heat ? "Ground surface temperature" : "Green cover"} will
                appear here
                <br />
                once the data is verified.
              </p>
            )}
            {status !== "loading" && (
              <Button className="mt-6" onClick={() => retry(attempt + 1)}>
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
      </dialog>
    </div>
  );
}
