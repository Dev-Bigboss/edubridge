import { minorDigits } from "@/lib/domain/money";
import { TRAINING_LEVELS, type TrainingLevel } from "@/lib/domain/enums";
import { WEEKDAYS, type Weekday } from "@/lib/api/schemas/cohort";

/**
 * Translators from the backend's training and cohort records to our public catalogue shapes
 * (contracts/openapi/catalog.yaml). Pure, so they're tested without a network.
 *
 * Assumptions to confirm with the backend team (docs/backend-start-reminders.md):
 * - prices are in minor units (cents), like ours;
 * - `duration` is hours;
 * - trainings have no slug, so the id is used in links.
 */

export type BackendPricing = {
  instructorId?: string | null;
  basePrice: number;
  finalPrice: number;
  currency: string;
  unit: string;
  isFree?: boolean;
  source?: string;
  ruleId?: string | null;
  effectiveDate?: string;
};

export type BackendTraining = {
  id: string;
  title: string;
  description: string;
  modalityId: string;
  categoryId: string;
  duration?: number | null;
  level: string;
  language: string;
  thumbnailUrl: string | null;
  status: string;
  metadata?: Record<string, unknown> | null;
  instructors?: {
    instructorId: string;
    customRate?: number | null;
    instructor?: { id: string; name: string; profileImageUrl?: string | null } | null;
  }[];
  modality?: { id: string; code: string; name: string } | null;
  category?: { id: string; name: string } | null;
  pricing?: BackendPricing | null;
  createdAt: string;
  updatedAt?: string;
};

export type BackendCohort = {
  id: string;
  trainingId: string;
  name: string;
  startDate: string;
  endDate: string;
  enrolmentDeadline: string;
  capacity: number;
  status: string;
  designatedPricingInstructorId?: string | null;
  sessions?: { id: string; startUtc: string; endUtc: string; instructorId?: string | null }[];
  pricing?: BackendPricing | null;
  confirmedEnrolmentsCount?: number;
};

const UNITS = ["PER_SEAT", "PER_SESSION", "PER_HOUR"] as const;
const VISIBLE_COHORTS = new Set(["OPEN", "FULL", "CLOSED", "IN_PROGRESS"]);

export const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

function level(raw: string): TrainingLevel {
  const up = raw?.toUpperCase();
  return (TRAINING_LEVELS as readonly string[]).includes(up) ? (up as TrainingLevel) : "ALL_LEVELS";
}

/** Our price shape needs a positive whole amount; free and missing prices become null. */
/**
 * The backend prices in whole currency units (110 = $110.00); our Money is minor units (cents).
 * Checked against the seeded catalogue on 28 Dec 2026.
 */
export const toMinor = (major: number, currency = "USD") => Math.round(major * 10 ** minorDigits(currency.toUpperCase()));
export const toMajor = (minor: number, currency = "USD") => minor / 10 ** minorDigits(currency.toUpperCase());

export function toPrice(p: BackendPricing | null | undefined) {
  if (!p || p.isFree) return null;
  const amount = toMinor(p.finalPrice, p.currency || "USD");
  if (!(amount > 0)) return null;
  const unit = (UNITS as readonly string[]).includes(p.unit) ? (p.unit as (typeof UNITS)[number]) : "PER_SEAT";
  return { amount, currency: (p.currency || "USD").toUpperCase(), unit };
}

/** The backend has no summary field: the first sentence of the description, kept short. */
export function summaryOf(description: string) {
  const text = description.replace(/\s+/g, " ").trim();
  const first = text.split(/(?<=[.!?])\s/)[0] ?? text;
  return first.length > 160 ? `${first.slice(0, 157).trimEnd()}...` : first;
}

function thumbnail(t: BackendTraining) {
  if (!t.thumbnailUrl) return null;
  return {
    id: `thumb_${t.id}`,
    purpose: "THUMBNAIL" as const,
    name: t.title,
    content_type: "image/*",
    size_bytes: 0,
    scan_status: "CLEAN" as const,
    url: t.thumbnailUrl,
  };
}

function instructors(t: BackendTraining) {
  return (t.instructors ?? []).map((i) => ({
    id: i.instructor?.id ?? i.instructorId,
    name: i.instructor?.name ?? "Instructor",
    avatar_url: i.instructor?.profileImageUrl ?? null,
    headline: null,
  }));
}

export function toCard(t: BackendTraining, nextStartDate: string | null = null) {
  return {
    id: t.id,
    slug: t.id,
    title: t.title,
    summary: summaryOf(t.description),
    thumbnail: thumbnail(t),
    level: level(t.level),
    language: t.language,
    duration_hours: t.duration && t.duration > 0 ? t.duration : null,
    category: { id: t.categoryId, name: t.category?.name ?? "", slug: slugify(t.category?.name ?? t.categoryId) },
    modality: { id: t.modalityId, code: t.modality?.code ?? "", name: t.modality?.name ?? "" },
    instructors: instructors(t),
    from_price: toPrice(t.pricing),
    next_start_date: nextStartDate,
    published_at: t.createdAt,
  };
}

/** Sessions are dated; our cohort describes a weekly pattern. Read it off the sessions (in UTC). */
export function scheduleOf(sessions: BackendCohort["sessions"]) {
  const sorted = [...(sessions ?? [])].sort((a, b) => a.startUtc.localeCompare(b.startUtc));
  const first = sorted[0];
  if (!first) return { schedule: { weekdays: ["MON"] as Weekday[], start_time: "00:00", duration_min: 60, timezone: "UTC" }, first: null };
  const start = new Date(first.startUtc);
  const minutes = Math.round((new Date(first.endUtc).getTime() - start.getTime()) / 60_000);
  const days = new Set(sorted.map((s) => WEEKDAYS[(new Date(s.startUtc).getUTCDay() + 6) % 7]));
  return {
    schedule: {
      weekdays: WEEKDAYS.filter((d) => days.has(d)),
      start_time: start.toISOString().slice(11, 16),
      duration_min: Math.min(480, Math.max(15, minutes || 60)),
      timezone: "UTC",
    },
    first: first.startUtc,
  };
}

export function toPublicCohort(c: BackendCohort, t: BackendTraining) {
  const { schedule, first } = scheduleOf(c.sessions);
  const instructorId =
    c.designatedPricingInstructorId ?? c.sessions?.find((s) => s.instructorId)?.instructorId ?? t.instructors?.[0]?.instructorId ?? "";
  const instructor = instructors(t).find((i) => i.id === instructorId) ?? {
    id: instructorId,
    name: "Instructor",
    avatar_url: null,
    headline: null,
  };
  return {
    id: c.id,
    name: c.name,
    start_date: c.startDate.slice(0, 10),
    end_date: c.endDate.slice(0, 10),
    schedule,
    session_count: c.sessions?.length ?? 0,
    first_session_at: first ?? `${c.startDate.slice(0, 10)}T00:00:00.000Z`,
    capacity: Math.max(1, c.capacity),
    min_enrolment: null,
    enrolled_count: c.confirmedEnrolmentsCount ?? 0,
    enrolment_deadline: c.enrolmentDeadline,
    status: c.status as "OPEN",
    instructor_id: instructorId,
    price: toPrice(c.pricing ?? t.pricing),
    instructor,
  };
}

export function visibleCohorts(cohorts: BackendCohort[]) {
  return cohorts
    .filter((c) => VISIBLE_COHORTS.has(c.status))
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
}

export function toDetail(t: BackendTraining, cohorts: BackendCohort[]) {
  const visible = visibleCohorts(cohorts);
  const next = visible.find((c) => c.status === "OPEN")?.startDate.slice(0, 10) ?? null;
  const isOneOnOne = t.modality?.code === "ONE_ON_ONE";
  return {
    ...toCard(t, next),
    free_sessions: isOneOnOne && !!t.pricing && (t.pricing.isFree === true || t.pricing.finalPrice <= 0),
    description: t.description,
    details: Object.entries(t.metadata ?? {})
      .filter(([k]) => !k.startsWith("_"))
      .filter(([, v]) => typeof v === "string" ? v.trim() !== "" : Array.isArray(v) && v.length > 0)
      .map(([key, value]) => ({
        key,
        label: key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase()),
        value: Array.isArray(value) ? value.map(String) : String(value),
      })),
    instructors: instructors(t).map((i) => {
      const rate = t.instructors?.find((x) => x.instructorId === i.id)?.customRate;
      const price =
        isOneOnOne && rate && t.pricing
          ? toPrice({ ...t.pricing, finalPrice: rate })
          : isOneOnOne
            ? toPrice(t.pricing)
            : null;
      return { ...i, price };
    }),
    cohorts: visible.map((c) => toPublicCohort(c, t)),
  };
}

/* ---------------------------- enrolments, notifications ---------------------------- */

const ENROLMENT_STATUS = { CONFIRMED: "CONFIRMED", CANCELLED: "CANCELLED" } as const;

export function toLearnerEnrolment(e: {
  id: string;
  learnerId: string;
  cohortId: string;
  status: string;
  enrolledAt: string;
  cohort: BackendCohort & { training: BackendTraining };
}, now = new Date()) {
  const t = e.cohort.training;
  const next = [...(e.cohort.sessions ?? [])]
    .filter((s) => (s as { status?: string }).status !== "CANCELLED" && new Date(s.endUtc) > now)
    .sort((a, b) => a.startUtc.localeCompare(b.startUtc))[0] as
    | { id: string; startUtc: string; endUtc: string; joinUrl?: string | null }
    | undefined;
  return {
    enrolment: {
      id: e.id,
      learner_id: e.learnerId,
      training_id: t.id,
      cohort_id: e.cohortId,
      status: ENROLMENT_STATUS[e.status as keyof typeof ENROLMENT_STATUS] ?? "CONFIRMED",
      // No payments on the backend yet.
      price: toPrice(e.cohort.pricing ?? t.pricing),
      payment_id: null,
      created_at: e.enrolledAt,
      confirmed_at: e.status === "CONFIRMED" ? e.enrolledAt : null,
    },
    training: {
      id: t.id,
      slug: t.id,
      title: t.title,
      status: (["PUBLISHED", "ARCHIVED", "DRAFT"].includes(t.status) ? t.status : "PUBLISHED") as "PUBLISHED",
      category_name: t.category?.name ?? "",
    },
    cohort: toPublicCohort(e.cohort, t),
    // Only offer the class when it has a join link; until then the learner sees the dates.
    next_session: next?.joinUrl ? { id: next.id, start_utc: next.startUtc, end_utc: next.endUtc, join_url: next.joinUrl } : null,
    // Getting-ready checklist (ONB-5) isn't on the backend yet.
    checklist: null,
  };
}

/** Backend types are ours where they overlap; the rest keep their name and get a generic icon. */
const NOTIFICATION_TYPE: Record<string, string> = {
  COHORT_SCHEDULE_CHANGED: "COHORT_CHANGED",
  ENROLMENT_CONFIRMED: "PAYMENT_SUCCEEDED",
};

const NOTIFICATION_LINK: Record<string, string> = {
  ENROLMENT_CONFIRMED: "/learn/trainings",
  ENROLMENT_CANCELLED: "/learn/trainings",
  COHORT_SCHEDULE_CHANGED: "/learn/trainings",
  COHORT_CANCELLED: "/learn/trainings",
  INSTRUCTOR_APPROVED: "/teach",
};

export function toNotification(n: {
  id: string;
  type: string;
  title: string;
  body: string;
  metadata?: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string | null;
}) {
  const link = typeof n.metadata?.link === "string" && n.metadata.link.startsWith("/") ? n.metadata.link : null;
  return {
    id: n.id,
    type: NOTIFICATION_TYPE[n.type] ?? n.type,
    title: n.title,
    body: n.body,
    link: link ?? NOTIFICATION_LINK[n.type] ?? null,
    created_at: n.createdAt ?? new Date(0).toISOString(),
    read_at: n.readAt,
  };
}
