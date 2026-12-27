import { useEffect, useState } from "react";

export type Session = { token: string; admin: boolean };
export const statuses = {
  planned: "Planned",
  in_progress: "In progress",
  planted: "Planted",
  cancelled: "Cancelled",
};
export const groups = [
  "Students",
  "Residents",
  "Organisations",
  "Campuses",
] as const;
export type Drive = {
  capacity?: number;
  meeting?: string;
  suggestion?: string;
  candidate?: import("./SurveySpots").DriveSpot | null;
  participants?: (typeof groups)[number][];
  follow_up?: {
    kind: "Status" | "Survival";
    due: string;
    interval_days?: number;
  } | null;
  id: string;
  area_id: string;
  title: string;
  target: number;
  planned_on: string;
  status: keyof typeof statuses;
  revision: number;
  approved: boolean;
  planted?: number;
  planted_on?: string;
  surveys: {
    checked_on: string;
    height_m?: number;
    canopy_m?: number;
    health?: string;
    care?: string;
    replacements?: number;
    inspected: number;
    living: number;
    survival_percent: number | null;
  }[];
};

export class RequestError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function request<T>(
  url: string,
  token?: string,
  options: RequestInit = {},
): Promise<T> {
  const r = await fetch(url, {
    ...options,
    cache: "no-store",
    headers: {
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...(options.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  const payload = await r.json().catch(() => null);
  if (!r.ok || payload == null) {
    const detail = payload?.detail;
    throw new RequestError(
      r.status,
      typeof detail === "string"
        ? detail
        : r.status === 422
          ? "Check the form values and site boundary."
          : "Couldn’t reach the drive service.",
    );
  }
  return payload;
}

// Keep private responses scoped to the current URL and credential.
export function useList<T>(url: string, token?: string) {
  const [version, refresh] = useState(0);
  const [result, set] = useState<{
    url: string;
    token?: string;
    version: number;
    items?: T[];
    error?: RequestError;
  }>();
  useEffect(() => {
    if (!url) return;
    const ctrl = new AbortController();
    async function load() {
      const items: T[] = [];
      const limit = 500;
      for (;;) {
        const payload = await request<T[] | { items: T[]; total: number }>(
          url + "?limit=" + limit + "&offset=" + items.length,
          token,
          { signal: ctrl.signal },
        );
        const page = Array.isArray(payload) ? payload : payload.items;
        items.push(...page);
        if (
          !page.length ||
          (Array.isArray(payload)
            ? page.length < limit
            : items.length >= payload.total)
        )
          break;
      }
      if (!ctrl.signal.aborted) set({ url, token, version, items });
    }
    load().catch((error) => {
      if (!ctrl.signal.aborted) set({ url, token, version, error });
    });
    return () => ctrl.abort();
  }, [url, token, version]);
  const current =
    result?.url === url && result.token === token && result.version === version
      ? result
      : undefined;
  return {
    items: current?.items,
    error: current?.error,
    reload: () => refresh((n) => n + 1),
  };
}
