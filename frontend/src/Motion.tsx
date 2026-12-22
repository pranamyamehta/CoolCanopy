import { useEffect, useRef, useState } from "react";
import { Play, Pause } from "lucide-react";

export function useReducedMotion() {
  const [reduce, set] = useState(
    () => matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  useEffect(() => {
    const query = matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => set(query.matches);
    query.addEventListener?.("change", update);
    return () => query.removeEventListener?.("change", update);
  }, []);
  return reduce;
}

// Only the decorative copy interpolates. Assistive technology gets the final value.
export function Count({
  value,
  digits = 0,
  suffix = "",
}: {
  value: number;
  digits?: number;
  suffix?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const reduce = useReducedMotion();
  const previous = useRef(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const start = previous.current;
    const duration = 550;
    let frame = 0;
    const begin = performance.now();
    function tick(now: number) {
      const progress = reduce
        ? 1
        : Math.min(1, Math.max(0, (now - begin) / duration));
      previous.current = start + (value - start) * (1 - (1 - progress) ** 3);
      if (el) el.textContent = previous.current.toFixed(digits) + suffix;
      if (progress < 1) frame = requestAnimationFrame(tick);
    }
    tick(begin);
    return () => cancelAnimationFrame(frame);
  }, [value, reduce, digits, suffix]);
  return (
    <>
      <span className="sr-only">
        {value.toFixed(digits)}
        {suffix}
      </span>
      <span aria-hidden="true" ref={ref} />
    </>
  );
}

export function Timeline({
  periods,
  period,
  change,
  waiting,
}: {
  periods: string[];
  period: string;
  change: (p: string) => void;
  waiting: boolean;
}) {
  const years = periods.filter((y) => /^\d{4}$/.test(y)).sort();
  const index = years.indexOf(period);
  const [playing, setPlaying] = useState(false);
  const next = years[index + 1];
  const reduce = useReducedMotion();
  useEffect(() => {
    if (!playing || waiting || index < 0) return;
    if (!next) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => change(next), 1600);
    return () => clearTimeout(timer);
  }, [playing, waiting, index, next, change]);
  useEffect(() => {
    const stop = () => setPlaying(false);
    document.addEventListener("visibilitychange", stop);
    if (reduce) stop();
    return () => document.removeEventListener("visibilitychange", stop);
  }, [reduce]);
  if (years.length < 2) return null;
  function choose(i: number) {
    setPlaying(false);
    change(years[i]);
  }
  return (
    <div className="timeline" role="group" aria-label="Season playback">
      <button
        type="button"
        aria-label={playing ? "Pause years" : "Play years"}
        onClick={() => {
          if (!playing && (index < 0 || !next)) change(years[0]);
          setPlaying(!playing);
        }}
      >
        {playing ? <Pause /> : <Play />}
      </button>
      <div className="track">
        <input
          type="range"
          aria-label="Season year"
          aria-valuetext={index < 0 ? "Latest" : period}
          min={0}
          max={years.length - 1}
          value={Math.max(0, index)}
          className={index < 0 ? "unset" : ""}
          onChange={(e) => choose(Number(e.target.value))}
        />
        <div>
          {years.map((year, i) => (
            <button
              key={year}
              type="button"
              aria-pressed={year === period}
              onClick={() => choose(i)}
            >
              {year}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
