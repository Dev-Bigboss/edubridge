import type { AvailabilityInput } from "@/lib/api/schemas/bookings";

/**
 * Instructor hours on the live backend (/one-on-one/availability). It keeps weekly windows and
 * dated exceptions; a BLOCKED exception closes a day, OVERRIDE rows (one per time range) replace
 * that day's weekly hours. It has no booking notice, so that one setting stays in this browser.
 */

export const DAYS = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"] as const;

export type BackendWindow = { dayOfWeek: (typeof DAYS)[number]; startTime: string; endTime: string };
export type BackendException = {
  id: string;
  exceptionDate: string;
  type: "BLOCKED" | "OVERRIDE";
  startTime: string | null;
  endTime: string | null;
};
export type BackendHours = { timezone: string; availabilities: BackendWindow[]; exceptions: BackendException[] };
export type NewException = Omit<BackendException, "id">;

const NOTICE_KEY = "edubridge.live.notice-hours.v1";
const DEFAULT_NOTICE = 24;

export function readNotice(userId: string): number {
  try {
    const all = JSON.parse(window.localStorage.getItem(NOTICE_KEY) ?? "{}") as Record<string, { hours: number }>;
    return all[userId]?.hours ?? DEFAULT_NOTICE;
  } catch {
    return DEFAULT_NOTICE;
  }
}

export function writeNotice(userId: string, hours: number) {
  try {
    const all = JSON.parse(window.localStorage.getItem(NOTICE_KEY) ?? "{}") as Record<string, unknown>;
    all[userId] = { hours, saved_at: new Date().toISOString() };
    window.localStorage.setItem(NOTICE_KEY, JSON.stringify(all));
  } catch {
    /* storage blocked: the default notice applies */
  }
}

const hhmm = (t: string) => t.slice(0, 5);

export function toAvailability(h: BackendHours, noticeHours: number): AvailabilityInput {
  const byDate = new Map<string, { start: string; end: string }[]>();
  for (const e of [...h.exceptions].sort((a, b) => a.exceptionDate.localeCompare(b.exceptionDate))) {
    const ranges = byDate.get(e.exceptionDate) ?? [];
    if (e.type === "OVERRIDE" && e.startTime && e.endTime) ranges.push({ start: hhmm(e.startTime), end: hhmm(e.endTime) });
    byDate.set(e.exceptionDate, ranges);
  }
  return {
    timezone: h.timezone,
    weekly: h.availabilities.map((w) => ({
      weekday: DAYS.indexOf(w.dayOfWeek) + 1,
      start: hhmm(w.startTime),
      end: hhmm(w.endTime),
    })),
    overrides: [...byDate].map(([date, ranges]) => ({ date, ranges: ranges.sort((a, b) => a.start.localeCompare(b.start)) })),
    notice_hours: noticeHours,
  };
}

export function toWeeklyBody(a: AvailabilityInput) {
  return {
    timezone: a.timezone,
    availabilities: a.weekly.map((w) => ({ dayOfWeek: DAYS[w.weekday - 1], startTime: w.start, endTime: w.end })),
  };
}

/** The exception rows these overrides need. */
export function toExceptions(a: AvailabilityInput): NewException[] {
  return a.overrides.flatMap((o): NewException[] =>
    o.ranges.length === 0
      ? [{ exceptionDate: o.date, type: "BLOCKED" as const, startTime: null, endTime: null }]
      : o.ranges.map((r) => ({ exceptionDate: o.date, type: "OVERRIDE" as const, startTime: r.start, endTime: r.end })),
  );
}

const sig = (e: NewException) => `${e.exceptionDate}|${e.type}|${e.startTime ? hhmm(e.startTime) : ""}|${e.endTime ? hhmm(e.endTime) : ""}`;

/** What to delete and what to add so the backend matches the wanted exceptions. */
export function diffExceptions(current: BackendException[], wanted: NewException[]) {
  const want = new Set(wanted.map(sig));
  const have = new Set(current.map(sig));
  return {
    remove: current.filter((e) => !want.has(sig(e))).map((e) => e.id),
    add: wanted.filter((e) => !have.has(sig(e))),
  };
}
