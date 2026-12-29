import { ApiError } from "@/lib/api/client-error";
import { BACKEND_URL, backend, refresh } from "./backend";
import {
  isCategoryRule,
  roleOf,
  toAdminTraining,
  toAdminUserRow,
  toCategory,
  toCategoryBody,
  toOnboardingSections,
  toPricingRule,
  toRuleBody,
  toTrainingBody,
  type BackendCategory,
  type BackendRule,
  type BackendUser,
} from "./admin";
import type { CategoryInput, TrainingInput } from "@/lib/api/schemas/catalog";
import type { NewPricingRule } from "@/lib/api/schemas/pricing";
import type { CohortInput } from "@/lib/api/schemas/cohort";
import { freshFile } from "./files";
import { FREE_PAYMENT, LAST_PAYMENT, lastCheckout, rememberCheckout, toAdminPage, toAdminRow, toLearnerPayments, toPayment, toPaymentDetail, type BackendPayment } from "./payments";
import { toBooking, toResponse, toSlots, type BackendBooking, type BackendSlots, type People } from "./bookings";
import { diffExceptions, readNotice, toAvailability, toExceptions, toWeeklyBody, writeNotice, type BackendHours } from "./hours";
import type { AvailabilityInput } from "@/lib/api/schemas/bookings";
import { clearDraft, missingSteps, readDraft, saveStep, stepsFor, toState as toOnboardingState, toSubmitBody, writeDraft } from "./onboarding";
import { searchCatalog } from "@/lib/domain/catalog";
import type { CatalogSort } from "@/lib/api/schemas/catalog";
import { toCard, toDetail, toLearnerEnrolment, toNotification, toPublicCohort, visibleCohorts, toPrice, toMinor, type BackendCohort, type BackendPricing, type BackendTraining } from "./trainings";
import { clearSession, getAccessToken, getHints, getRefreshToken, saveSession, updateHints, type SessionHints } from "./tokens";

/**
 * Adapter from our contracts (contracts/openapi) to the live backend. Each route takes the
 * request our hooks already send and returns the response shape they already expect, so
 * screens don't change when a module goes live.
 *
 * A module is live when it's listed in NEXT_PUBLIC_LIVE_MODULES (comma separated) and
 * NEXT_PUBLIC_BACKEND_URL is set. Everything else keeps using demo data, or answers
 * "not available yet" when demo data is off.
 */

export const LIVE_MODULES = new Set(
  (process.env.NEXT_PUBLIC_LIVE_MODULES ?? "")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean),
);

type Call = { body?: unknown; query?: Record<string, unknown>; signal?: AbortSignal };
type Handler = (params: Record<string, string>, call: Call) => Promise<unknown>;
type Route = { module: string; method: string; pattern: RegExp; keys: string[]; handler: Handler };

const routes: Route[] = [];

function on(module: string, method: string, path: string, handler: Handler) {
  const keys: string[] = [];
  const pattern = new RegExp(
    "^" + path.replace(/\{(\w+)\}/g, (_, k: string) => (keys.push(k), "([^/]+)")) + "$",
  );
  routes.push({ module, method, pattern, keys, handler });
}

export function matchLive(method: string, path: string): ((call: Call) => Promise<unknown>) | null {
  if (!BACKEND_URL || LIVE_MODULES.size === 0) return null;
  const clean = path.split("?")[0];
  for (const r of routes) {
    if (r.method !== method || !LIVE_MODULES.has(r.module)) continue;
    const m = r.pattern.exec(clean);
    if (!m) continue;
    const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
    return (call) => r.handler(params, call);
  }
  return null;
}

/** True when this path belongs to the live backend at all, so unmatched calls can say "not yet". */
export const liveEnabled = () => Boolean(BACKEND_URL) && LIVE_MODULES.size > 0;

/* ---------------------------------- auth ---------------------------------- */

type BackendMe = { id: string; email: string; name: string; timezone?: string | null; profileImageUrl?: string | null };
type TokenData = {
  accessToken: string;
  refreshToken: string;
  roles: string[];
  onboardingStatus?: string | null;
  learnerOnboardingStatus?: string | null;
  instructorApprovalStatus?: string | null;
};

const APPROVAL: Record<string, "PENDING" | "APPROVED" | "REJECTED" | null> = {
  DRAFT: null,
  PENDING_APPROVAL: "PENDING",
  APPROVED: "APPROVED",
  REJECTED: "REJECTED",
};

/** Exported for tests. The backend has no ADMIN role; BACKOFFICE is its admin. */
export function toUser(me: BackendMe, hints: SessionHints) {
  const roles = hints.roles.map((r) => r.toUpperCase());
  const role = roles.includes("BACKOFFICE") || roles.includes("ADMIN")
    ? "ADMIN"
    : roles.includes("INSTRUCTOR")
      ? "INSTRUCTOR"
      : "LEARNER";
  let onboarding: "NOT_STARTED" | "COMPLETED" = "COMPLETED";
  let approval: "PENDING" | "APPROVED" | "REJECTED" | null = null;
  if (role === "INSTRUCTOR") {
    const s = hints.instructorApprovalStatus ?? "DRAFT";
    approval = APPROVAL[s] ?? null;
    onboarding = s === "DRAFT" ? "NOT_STARTED" : "COMPLETED";
  } else if (role === "LEARNER") {
    onboarding = hints.learnerOnboardingStatus === "COMPLETED" ? "COMPLETED" : "NOT_STARTED";
  }
  return {
    id: me.id,
    role,
    email: me.email,
    name: me.name,
    timezone: me.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone,
    status: "ACTIVE",
    avatar_url: me.profileImageUrl ?? null,
    onboarding_status: onboarding,
    approval_status: approval,
    // Every sign-in on this backend goes through an emailed code.
    mfa_enabled: true,
    // Not tracked by the backend yet; see docs/backend-start-reminders.md.
    consent_required: false,
    impersonated_by: null,
  };
}

function hintsFrom(data: TokenData): SessionHints {
  return {
    roles: data.roles ?? [],
    learnerOnboardingStatus: data.learnerOnboardingStatus ?? null,
    instructorApprovalStatus: data.instructorApprovalStatus ?? null,
  };
}

async function currentUser(signal?: AbortSignal) {
  if (!getAccessToken() && !(await refresh())) {
    throw new ApiError(401, { code: "UNAUTHENTICATED", message: "Please sign in to continue." });
  }
  const { data } = await backend<BackendMe>("/users/me", { signal });
  return { user: toUser(data, getHints() ?? { roles: [] }) };
}

on("auth", "GET", "/auth/me", (_, { signal }) => currentUser(signal));

on("auth", "POST", "/auth/login", async (_, { body }) => {
  let data: Partial<TokenData> & { requires2FA?: boolean; mfaToken?: string };
  try {
    ({ data } = await backend<typeof data>("/login", { method: "POST", body, auth: false }));
  } catch (err) {
    // Unknown email comes back as 404 and a wrong password as 401. Say the same for both, so
    // the form doesn't reveal which addresses have accounts.
    if (err instanceof ApiError && (err.status === 401 || err.status === 404)) {
      throw new ApiError(401, { code: "INVALID_CREDENTIALS", message: "That email and password don't match. Check them and try again." });
    }
    throw err;
  }
  if (data.accessToken && data.refreshToken) {
    saveSession({ accessToken: data.accessToken, refreshToken: data.refreshToken }, hintsFrom(data as TokenData));
    return { mfa_required: false, ...(await currentUser()) };
  }
  return { mfa_required: true, mfa_challenge_id: data.mfaToken ?? "" };
});

on("auth", "POST", "/auth/mfa/verify", async (_, { body }) => {
  const { mfa_challenge_id, code } = body as { mfa_challenge_id: string; code: string };
  const { data } = await backend<TokenData>("/login/verify-otp", {
    method: "POST",
    body: { mfaToken: mfa_challenge_id, otp: code },
    auth: false,
  });
  saveSession(data, hintsFrom(data));
  return currentUser();
});

on("auth", "POST", "/auth/logout", async () => {
  const token = getRefreshToken();
  try {
    if (token) await backend("/logout", { method: "POST", body: { token } });
  } catch {
    /* signing out locally is what matters */
  }
  clearSession();
  return undefined;
});

on("auth", "POST", "/auth/register", async (_, { body }) => {
  const b = body as { role: string; name: string; email: string; password: string; timezone: string };
  await backend("/register", {
    method: "POST",
    auth: false,
    body: { name: b.name, email: b.email, password: b.password, timezone: b.timezone, role: b.role },
  });
  return { email: b.email };
});

on("auth", "POST", "/auth/email/resend", async (_, { body }) => {
  await backend("/users/resend-verification", { method: "POST", body, auth: false });
  return undefined;
});

on("auth", "POST", "/auth/password/forgot", async (_, { body }) => {
  await backend("/reset-password/send-email", { method: "POST", body, auth: false });
  return undefined;
});

/* --------------------------------- catalog -------------------------------- */

type BackendModality = { id: string; code: string; name: string; active: boolean };

on("catalog", "GET", "/catalog/categories", async (_, { query = {}, signal }) => {
  const { data } = await backend<BackendCategory[]>("/categories", { signal, auth: false });
  const all = data.map(toCategory);
  // The public route only lists active ones; admins ask for the rest too.
  return { items: query.include_inactive ? all : all.filter((c) => c.active) };
});

on("catalog", "GET", "/catalog/modalities", async (_, { signal }) => {
  const { data } = await backend<BackendModality[]>("/modalities", { signal, auth: false });
  return {
    items: data.map((m) => ({
      id: m.id,
      code: m.code,
      name: m.name,
      active: m.active,
      // Pricing units per modality aren't in the backend yet; these match the seeded demo data.
      pricing_units: m.code === "ONE_ON_ONE" ? ["PER_HOUR", "PER_SESSION"] : ["PER_SEAT"],
    })),
  };
});

/* -------------------------------- trainings -------------------------------- */

const num = (v: unknown) => (v === undefined || v === null || v === "" ? undefined : Number(v));

/**
 * The catalogue is small, so we load every published training and filter and sort here with the
 * same code the demo uses. Move filters to the backend's query params when it grows.
 */
on("catalog", "GET", "/catalog/trainings", async (_, { query = {}, signal }) => {
  const { data } = await backend<BackendTraining[]>("/trainings/catalog", { query: { limit: 100 }, signal, auth: false });
  const cards = data.filter((t) => t.status === "PUBLISHED").map((t) => toCard(t));
  const items = searchCatalog(cards, {
    q: (query.q as string) || undefined,
    category: (query.category as string) || undefined,
    modality: (query.modality as string) || undefined,
    language: (query.language as string) || undefined,
    instructor: (query.instructor as string) || undefined,
    price_min: num(query.price_min),
    price_max: num(query.price_max),
    sort: (query.sort as CatalogSort) || undefined,
  });
  const people = new Map(cards.flatMap((c) => c.instructors).map((i) => [i.id, { id: i.id, name: i.name }]));
  return {
    items,
    next_cursor: null,
    total: items.length,
    facets: {
      instructors: [...people.values()].sort((a, b) => a.name.localeCompare(b.name)),
      languages: [...new Set(cards.map((c) => c.language))].sort(),
    },
  };
});

async function publishedTraining(id: string, signal?: AbortSignal) {
  const { data } = await backend<BackendTraining>(`/trainings/${encodeURIComponent(id)}`, { signal });
  if (!data || data.status !== "PUBLISHED") {
    throw new ApiError(404, {
      code: "NOT_FOUND",
      message: "That training isn't in the catalogue. It may have been archived or renamed.",
    });
  }
  return data;
}

on("catalog", "GET", "/catalog/trainings/{slug}", async ({ slug }, { signal }) => {
  const training = await publishedTraining(slug, signal);
  const { data: cohorts } = await backend<BackendCohort[]>("/cohorts", {
    query: { trainingId: training.id, limit: 50 },
    signal,
  });
  return { training: toDetail(training, cohorts ?? []) };
});

on("catalog", "GET", "/catalog/cohorts/{id}", async ({ id }, { signal }) => {
  const { data: cohort } = await backend<BackendCohort>(`/cohorts/${encodeURIComponent(id)}`, { signal });
  const training = await publishedTraining(cohort.trainingId, signal);
  if (!visibleCohorts([cohort]).length) {
    throw new ApiError(404, { code: "NOT_FOUND", message: "That cohort isn't available. It may have been cancelled or removed." });
  }
  return { cohort: toPublicCohort(cohort, training), training: toCard(training) };
});

/* -------------------------------- enrolments ------------------------------- */

type BackendEnrolment = {
  id: string;
  learnerId: string;
  cohortId: string;
  status: string;
  enrolledAt: string;
  cohort: BackendCohort & { training: BackendTraining; category?: { name: string } };
};

on("enrolments", "GET", "/me/enrolments", async (_, { signal }) => {
  const { data } = await backend<BackendEnrolment[]>("/enrolments/me", {
    query: { limit: 100, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone },
    signal,
  });
  return { items: (data ?? []).filter((e) => e.cohort?.training).map((e) => toLearnerEnrolment(e)) };
});

/* ------------------------------- notifications ----------------------------- */

type BackendNotification = {
  id: string;
  type: string;
  channel: string;
  title: string;
  body: string;
  metadata?: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string | null;
};

on("notifications", "GET", "/me/notifications/unread-count", async (_, { signal }) => {
  const { data, meta } = await backend<BackendNotification[]>("/notifications/me", {
    query: { unreadOnly: true, limit: 100 },
    signal,
  });
  // `meta.total` would count email copies too, so count the in-app ones we were given.
  const inApp = (data ?? []).filter((n) => n.channel !== "EMAIL").length;
  return { unread_count: meta && meta.totalPages > 1 ? Math.max(inApp, meta.total) : inApp };
});

on("notifications", "GET", "/me/notifications", async (_, { query = {}, signal }) => {
  const page = Number(query.cursor ?? 1) || 1;
  const limit = Number(query.limit ?? 20) || 20;
  const [list, unread] = await Promise.all([
    backend<BackendNotification[]>("/notifications/me", {
      query: { page, limit, unreadOnly: query.unread_only ? true : undefined, sort: "createdAt:desc" },
      signal,
    }),
    backend<BackendNotification[]>("/notifications/me", { query: { unreadOnly: true, limit: 100 }, signal }),
  ]);
  const more = list.meta ? list.meta.page < list.meta.totalPages : false;
  return {
    items: (list.data ?? []).filter((n) => n.channel !== "EMAIL").map(toNotification),
    next_cursor: more ? String(page + 1) : null,
    unread_count: (unread.data ?? []).filter((n) => n.channel !== "EMAIL").length,
  };
});

on("notifications", "POST", "/me/notifications/read-all", async () => {
  await backend("/notifications/read-all", { method: "PATCH" });
  return undefined;
});

on("notifications", "POST", "/me/notifications/{id}/read", async ({ id }) => {
  await backend(`/notifications/${encodeURIComponent(id)}/read`, { method: "PATCH" });
  return undefined;
});

/* ---------------------------------- admin ---------------------------------- */

const notYet = (what: string) =>
  new ApiError(501, { code: "NOT_AVAILABLE", message: `${what} isn't available yet. The EduBridge team is adding it.` });

const text = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase() : "");

// Categories and formats

on("admin", "POST", "/admin/categories", async (_, { body }) => {
  const { data } = await backend<{ id: string }>("/categories", { method: "POST", body: toCategoryBody(body as Partial<CategoryInput>) });
  return { category: await categoryById(data.id) };
});

on("admin", "PATCH", "/admin/categories/{id}", async ({ id }, { body }) => {
  await backend(`/categories/${encodeURIComponent(id)}`, { method: "PUT", body: toCategoryBody(body as Partial<CategoryInput>) });
  return { category: await categoryById(id) };
});

async function categoryById(id: string) {
  const { data } = await backend<BackendCategory[]>("/categories");
  const found = data.find((c) => c.id === id);
  if (!found) throw new ApiError(404, { code: "NOT_FOUND", message: "We couldn't find that category." });
  return toCategory(found);
}

on("admin", "POST", "/admin/modalities", async (_, { body }) => {
  const b = body as { code: string; name: string; active?: boolean };
  await backend("/modalities", { method: "POST", body: { code: b.code, name: b.name, active: b.active ?? true } });
  const { data } = await backend<{ id: string; code: string; name: string; active: boolean }[]>("/modalities");
  const m = data.find((x) => x.code === b.code);
  if (!m) throw new ApiError(404, { code: "NOT_FOUND", message: "We couldn't find that format." });
  return { modality: { id: m.id, code: m.code, name: m.name, active: m.active, pricing_units: (body as { pricing_units?: string[] }).pricing_units ?? ["PER_SEAT"] } };
});

on("admin", "PATCH", "/admin/modalities/{id}", async () => {
  throw notYet("Editing a format");
});

// Trainings

on("admin", "GET", "/admin/trainings", async (_, { query = {}, signal }) => {
  const { data } = await backend<BackendTraining[]>("/trainings", {
    query: {
      limit: 100,
      status: (query.status as string) || undefined,
      categoryId: (query.category_id as string) || undefined,
      modalityId: (query.modality_id as string) || undefined,
      sort: "createdAt:desc",
    },
    signal,
  });
  const q = text(query.q);
  const items = data.map(toAdminTraining).filter((t) => !q || t.title.toLowerCase().includes(q));
  return { items, next_cursor: null, total: items.length };
});

async function adminTraining(id: string, signal?: AbortSignal) {
  const { data } = await backend<BackendTraining>(`/trainings/${encodeURIComponent(id)}`, { signal });
  return data;
}

on("admin", "GET", "/admin/trainings/{id}", async ({ id }, { signal }) => ({ training: toAdminTraining(await adminTraining(id, signal)) }));

on("admin", "POST", "/admin/trainings", async (_, { body }) => {
  const { data } = await backend<{ id: string }>("/trainings", { method: "POST", body: toTrainingBody(body as TrainingInput) });
  return { training: toAdminTraining(await adminTraining(data.id)) };
});

on("admin", "PATCH", "/admin/trainings/{id}", async ({ id }, { body }) => {
  const current = await adminTraining(id);
  await backend(`/trainings/${encodeURIComponent(id)}`, { method: "PUT", body: toTrainingBody(body as TrainingInput, current.metadata) });
  return { training: toAdminTraining(await adminTraining(id)) };
});

on("admin", "POST", "/admin/trainings/{id}/{action}", async ({ id, action }) => {
  if (action !== "publish" && action !== "archive") throw notYet("Moving a training back to draft");
  await backend(`/trainings/${encodeURIComponent(id)}/${action}`, { method: "POST" });
  return { training: toAdminTraining(await adminTraining(id)) };
});

// Users and approvals

async function allUsers(signal?: AbortSignal, search?: string) {
  const { data } = await backend<BackendUser[]>("/users", { query: { limit: 100, search: search || undefined }, signal });
  return data ?? [];
}

on("admin", "GET", "/admin/instructors", async (_, { signal }) => {
  const users = await allUsers(signal);
  return {
    items: users
      .filter((u) => roleOf(u) === "INSTRUCTOR" && u.instructorProfile?.approvalStatus === "APPROVED")
      .map((u) => ({ id: u.id, name: u.name, email: u.email, avatar_url: u.profileImageUrl ?? null, headline: u.instructorProfile?.headline ?? null }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
});

on("admin", "GET", "/admin/users", async (_, { query = {}, signal }) => {
  const rows = (await allUsers(signal)).map(toAdminUserRow);
  const q = text(query.q);
  const items = rows
    .filter((u) => !q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q))
    .filter((u) => !query.role || u.role === query.role)
    .filter((u) => !query.status || u.status === query.status)
    .filter((u) => !query.approval || u.approval_status === query.approval)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  return {
    items,
    next_cursor: null,
    total: items.length,
    pending_approvals: rows.filter((u) => u.approval_status === "PENDING").length,
  };
});

on("admin", "GET", "/admin/users/{id}", async ({ id }, { signal }) => {
  const { data } = await backend<BackendUser>(`/users/${encodeURIComponent(id)}`, { signal });
  return {
    user: toAdminUserRow(data),
    onboarding: toOnboardingSections(data),
    // Not on the backend yet.
    stats: { enrolments: 0, trainings_taught: 0, payments_total: 0 },
    history: [],
  };
});

on("admin", "POST", "/admin/users/{id}/{action}", async ({ id, action }, { body }) => {
  if (action !== "approve" && action !== "reject") throw notYet("This account action");
  await backend(`/users/instructors/${encodeURIComponent(id)}/approval`, {
    method: "PUT",
    body: { approved: action === "approve", rejectionReason: action === "reject" ? ((body as { reason?: string })?.reason ?? null) : null },
  });
  return undefined;
});

// Pricing

on("admin", "GET", "/admin/pricing/rules", async (_, { signal }) => {
  const { data } = await backend<BackendRule[]>("/pricing/rules", { query: { limit: 100 }, signal });
  return { items: data.filter(isCategoryRule).map(toPricingRule) };
});

on("admin", "POST", "/admin/pricing/rules", async (_, { body }) => {
  const input = body as NewPricingRule;
  const { data } = await backend<{ id: string }>("/pricing/rules", { method: "POST", body: toRuleBody(input) });
  return { rule: { ...input, id: data.id, effective_to: null, created_by: "", created_at: new Date().toISOString() } };
});

on("catalog", "GET", "/pricing/quote", async (_, { query = {}, signal }) => {
  const { data } = await backend<BackendPricing>("/pricing/resolve", {
    query: { trainingId: query.training_id as string, instructorId: (query.instructor_id as string) || undefined },
    signal,
  });
  const price = toPrice(data);
  return {
    training_id: query.training_id,
    instructor_id: data.instructorId ?? null,
    amount: price?.amount ?? 0,
    currency: price?.currency ?? "USD",
    unit: price?.unit ?? "PER_SEAT",
    // Their category rule and pilot promotion both count as "the rule" for us.
    source: data.source === "TRAINING_OVERRIDE" || data.source === "INSTRUCTOR_RATE" ? data.source : "RULE",
    rule_id: data.ruleId ?? null,
    at: data.effectiveDate ?? new Date().toISOString(),
  };
});

// Cohorts

/** Our weekdays to the backend's 0-6 (Sunday first, as JavaScript counts). */
const DAY_NUMBER: Record<string, number> = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6 };

const COHORT_STATUS: Record<string, string> = {
  open: "OPEN",
  close: "CLOSED",
  start: "IN_PROGRESS",
  complete: "COMPLETED",
  cancel: "CANCELLED",
};

type CohortWithTraining = BackendCohort & { training?: BackendTraining };

async function adminCohort(id: string, signal?: AbortSignal) {
  const { data } = await backend<CohortWithTraining>(`/cohorts/${encodeURIComponent(id)}`, { signal });
  const training = data.training ?? (await adminTraining(data.trainingId, signal));
  return toAdminCohort(data, training);
}

function toAdminCohort(c: BackendCohort, t: BackendTraining) {
  const { instructor, ...cohort } = toPublicCohort(c, t);
  delete (cohort as { price?: unknown }).price;
  return {
    ...cohort,
    // Admins see every status, including the ones learners don't.
    status: c.status as "OPEN",
    training_id: t.id,
    training_title: t.title,
    instructor_name: instructor.name,
  };
}

on("admin", "GET", "/admin/cohorts", async (_, { query = {}, signal }) => {
  const { data } = await backend<CohortWithTraining[]>("/cohorts", {
    query: { limit: 100, trainingId: (query.training_id as string) || undefined, status: (query.status as string) || undefined },
    signal,
  });
  const trainings = new Map<string, BackendTraining>();
  const items = [];
  for (const c of data ?? []) {
    const t = c.training ?? trainings.get(c.trainingId) ?? (await adminTraining(c.trainingId, signal));
    trainings.set(t.id, t);
    items.push(toAdminCohort(c, t));
  }
  return { items: items.sort((a, b) => a.start_date.localeCompare(b.start_date)) };
});

on("admin", "POST", "/admin/cohorts", async (_, { body }) => {
  const b = body as CohortInput;
  const { data } = await backend<{ id: string }>("/cohorts", {
    method: "POST",
    body: {
      trainingId: b.training_id,
      name: b.name,
      startDate: b.start_date,
      endDate: b.end_date,
      enrolmentDeadline: b.enrolment_deadline,
      capacity: b.capacity,
      status: "DRAFT",
      designatedPricingInstructorId: b.instructor_id,
      recurrence: {
        daysOfWeek: b.schedule.weekdays.map((d) => DAY_NUMBER[d]),
        startTime: b.schedule.start_time,
        durationMinutes: b.schedule.duration_min,
        timezone: b.schedule.timezone,
        titlePrefix: b.name,
      },
    },
  });
  return { cohort: await adminCohort(data.id) };
});

on("admin", "PATCH", "/admin/cohorts/{id}", async ({ id }, { body }) => {
  const b = body as Partial<CohortInput>;
  await backend(`/cohorts/${encodeURIComponent(id)}`, {
    method: "PUT",
    // The backend can't change the weekly pattern after creation; dates and seats it can.
    body: {
      ...(b.name !== undefined && { name: b.name }),
      ...(b.start_date !== undefined && { startDate: b.start_date }),
      ...(b.end_date !== undefined && { endDate: b.end_date }),
      ...(b.enrolment_deadline !== undefined && { enrolmentDeadline: b.enrolment_deadline }),
      ...(b.capacity !== undefined && { capacity: b.capacity }),
      ...(b.instructor_id !== undefined && { designatedPricingInstructorId: b.instructor_id }),
    },
  });
  return { cohort: await adminCohort(id) };
});

on("admin", "POST", "/admin/cohorts/{id}/{action}", async ({ id, action }) => {
  const status = COHORT_STATUS[action];
  if (!status) throw notYet("That cohort action");
  await backend(`/cohorts/${encodeURIComponent(id)}`, { method: "PUT", body: { status } });
  return { cohort: await adminCohort(id) };
});

/* -------------------------------- onboarding -------------------------------- */

async function onboardingContext(signal?: AbortSignal) {
  const { user } = await currentUser(signal);
  if (user.role === "ADMIN") throw new ApiError(404, { code: "NOT_FOUND", message: "Admins don't have onboarding." });
  const role = user.role as "LEARNER" | "INSTRUCTOR";
  const draft = readDraft(user.id);
  const status =
    user.onboarding_status === "COMPLETED" ? "COMPLETED" : draft.completed_steps.length ? "IN_PROGRESS" : "NOT_STARTED";
  return { user, role, draft, status };
}

on("onboarding", "GET", "/onboarding", async (_, { signal }) => {
  const { user, role, draft, status } = await onboardingContext(signal);
  return toOnboardingState(role, status, draft, user);
});

on("onboarding", "PUT", "/onboarding/sections/{section}", async ({ section }, { body }) => {
  const { user, role, draft } = await onboardingContext();
  if (!stepsFor(role).includes(section) || section === "payout") {
    throw new ApiError(404, { code: "NOT_FOUND", message: "Unknown step." });
  }
  const b = body as Record<string, unknown>;
  if (section === "profile" && typeof b.name === "string" && b.name.trim() !== user.name) {
    // The backend can change the name now; timezone and country go with the final submit.
    await backend(`/users/${encodeURIComponent(user.id)}`, { method: "PUT", body: { name: b.name.trim() } });
  }
  const next = saveStep(draft, section, body);
  writeDraft(user.id, next);
  return toOnboardingState(role, "IN_PROGRESS", next, user);
});

on("onboarding", "POST", "/onboarding/payout-link", async () => {
  // No payout provider on the backend yet: mark the step done so applicants aren't blocked.
  const { user, draft } = await onboardingContext();
  writeDraft(user.id, { ...draft, completed_steps: [...new Set([...draft.completed_steps, "payout"])] });
  return { url: "/onboarding/instructor?step=payout&payout=return" };
});

on("onboarding", "POST", "/onboarding/defer", async () => currentUser());

on("onboarding", "POST", "/onboarding/submit", async () => {
  const { user, role, draft } = await onboardingContext();
  const missing = missingSteps(role, draft);
  if (missing.length) {
    throw new ApiError(422, {
      code: "ONBOARDING_INCOMPLETE",
      message: `Finish these steps first: ${missing.join(", ")}.`,
      field_errors: { steps: missing },
    });
  }
  await backend(`/users/me/onboarding/${role === "LEARNER" ? "learner" : "instructor"}`, {
    method: "POST",
    body: toSubmitBody(role, draft),
  });
  updateHints(role === "LEARNER" ? { learnerOnboardingStatus: "COMPLETED" } : { instructorApprovalStatus: "PENDING_APPROVAL" });
  clearDraft(user.id);
  return currentUser();
});

/* ------------------------- sign-in codes and password ------------------------- */

on("auth", "POST", "/auth/email/verify", async (_, { body }) => {
  const b = body as { token?: string; email?: string; code?: string };
  if (!b.email || !b.code) {
    throw new ApiError(400, { code: "TOKEN_INVALID", message: "This link doesn't work here. Enter the 6-digit code from your email instead." });
  }
  const { data } = await backend<TokenData>("/users/verify-email", { method: "POST", auth: false, body: { email: b.email, code: b.code } });
  saveSession(data, hintsFrom(data));
  return currentUser();
});

on("auth", "POST", "/auth/password/reset", async (_, { body }) => {
  const b = body as { token?: string; email?: string; code?: string; password: string };
  if (!b.email || !b.code) {
    throw new ApiError(400, { code: "TOKEN_INVALID", message: "Request a reset code and enter it with your new password." });
  }
  await backend("/reset-password", {
    method: "PUT",
    auth: false,
    body: { email: b.email, otp: b.code, password: b.password, confirmPassword: b.password },
  });
  clearSession();
  return undefined;
});

on("auth", "POST", "/auth/mfa/resend", async (_, { body }) => {
  await backend("/login/resend-otp", { method: "POST", auth: false, body: { mfaToken: (body as { mfa_challenge_id: string }).mfa_challenge_id } });
  return undefined;
});

on("account", "POST", "/me/password", async (_, { body }) => {
  const b = body as { current_password: string; new_password: string };
  const { user } = await currentUser();
  try {
    await backend(`/users/change-password/${encodeURIComponent(user.id)}`, {
      method: "PUT",
      body: { password: b.current_password, newPassword: b.new_password, confirmPassword: b.new_password },
    });
  } catch (err) {
    // The form shows this under the current password, as our contract does.
    if (err instanceof ApiError && (err.status === 400 || err.status === 401 || err.status === 403)) {
      throw new ApiError(422, {
        code: "VALIDATION_FAILED",
        message: "Your current password is incorrect.",
        field_errors: { current_password: ["Your current password is incorrect."] },
      });
    }
    throw err;
  }
  return undefined;
});

/* ------------------------------ free enrolment ------------------------------ */

async function checkoutView(cohortId: string, signal?: AbortSignal) {
  const { data: cohort } = await backend<BackendCohort>(`/cohorts/${encodeURIComponent(cohortId)}`, { signal });
  const training = await publishedTraining(cohort.trainingId, signal);
  if (!visibleCohorts([cohort]).length) {
    throw new ApiError(404, { code: "NOT_FOUND", message: "That cohort isn't available. It may have been cancelled or removed." });
  }
  const pricing = cohort.pricing ?? training.pricing ?? null;
  const free = !!pricing && (pricing.isFree === true || pricing.finalPrice <= 0);
  const { data: mine } = await backend<{ cohortId: string; status: string }[]>("/enrolments/me", { query: { limit: 100 }, signal });
  const seatsLeft = (cohort as { remainingSeats?: number }).remainingSeats;
  const blocked = (mine ?? []).some((e) => e.cohortId === cohort.id && e.status === "CONFIRMED")
    ? ("ALREADY_ENROLLED" as const)
    : cohort.status === "FULL" || seatsLeft === 0
      ? ("FULL" as const)
      : cohort.status !== "OPEN"
        ? ("NOT_OPEN" as const)
        : new Date(cohort.enrolmentDeadline) < new Date()
          ? ("DEADLINE_PASSED" as const)
          : pricing
            ? null
            : ("NO_PRICE" as const);
  return { cohort, training, free, blocked, price: toPrice(pricing) };
}

on("enrolments", "GET", "/checkout/cohorts/{id}", async ({ id }, { signal }) => {
  const { cohort, training, free, blocked, price } = await checkoutView(id, signal);
  // The backend works out the final amount at checkout; this is the listed price for one seat.
  const breakdown = price && !free
    ? { currency: price.currency, unit_price: price, quantity: 1, duration_min: null, subtotal: price.amount, discount: 0, tax: 0, total: price.amount }
    : null;
  return { cohort: toPublicCohort(cohort, training), training: toCard(training), breakdown, blocked, free: free && !blocked };
});

on("enrolments", "POST", "/me/enrolments", async (_, { body }) => {
  const cohortId = (body as { cohort_id: string }).cohort_id;
  const { free, blocked } = await checkoutView(cohortId);
  if (blocked && blocked !== "NO_PRICE") throw new ApiError(409, { code: blocked, message: "You can't join this cohort right now." });
  if (!free) throw new ApiError(409, { code: "NOT_FREE", message: "This cohort has a price. Paid enrolment opens soon." });
  await backend(`/cohorts/${encodeURIComponent(cohortId)}/enrol`, { method: "POST" });
  const { data } = await backend<BackendEnrolment[]>("/enrolments/me", { query: { limit: 100 } });
  const mine = (data ?? []).find((e) => e.cohortId === cohortId);
  if (!mine) return { enrolment: null };
  return { enrolment: toLearnerEnrolment(mine).enrolment };
});

/* ---------------------------------- files ---------------------------------- */

on("files", "GET", "/uploads/{id}", async ({ id }, { signal }) => {
  const file = await freshFile(id, signal);
  if (!file) throw new ApiError(404, { code: "NOT_FOUND", message: "We couldn't find that file." });
  return { file };
});

/* ------------------------------ schedule and attendance ------------------------------ */

type BackendSession = { id: string; cohortId?: string; title?: string; startUtc: string; endUtc: string; joinUrl?: string | null; status?: string };
type BackendAttendance = {
  learnerId?: string;
  learner?: { id?: string; name?: string } | null;
  name?: string;
  status?: string | null;
  notes?: string | null;
};

/** Ours has LATE; theirs has EXCUSED. LATE is sent as PRESENT with a note, read back from it. */
function fromBackendMark(a: BackendAttendance) {
  if (a.status === "PRESENT") return a.notes === "LATE" ? ("LATE" as const) : ("PRESENT" as const);
  if (a.status === "ABSENT" || a.status === "EXCUSED") return "ABSENT" as const;
  return null;
}

function attendanceRows(data: unknown): BackendAttendance[] {
  if (Array.isArray(data)) return data as BackendAttendance[];
  const d = data as { attendances?: unknown; roster?: unknown; items?: unknown } | null;
  const list = d?.attendances ?? d?.roster ?? d?.items;
  return Array.isArray(list) ? (list as BackendAttendance[]) : [];
}

async function myCohorts(signal?: AbortSignal) {
  const { user } = await currentUser(signal);
  const { data } = await backend<(BackendCohort & { training?: BackendTraining; sessions?: BackendSession[] })[]>("/cohorts", {
    query: { instructorId: user.id, limit: 100, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone },
    signal,
  });
  return data ?? [];
}

function toScheduleItem(s: BackendSession, c: BackendCohort & { training?: BackendTraining }, marks: BackendAttendance[] | null) {
  const status = s.status === "CANCELLED" ? "CANCELLED" : s.status === "COMPLETED" ? "COMPLETED" : "SCHEDULED";
  const present = (marks ?? []).filter((m) => m.status === "PRESENT").length;
  return {
    id: s.id,
    kind: "COHORT" as const,
    training_title: c.training?.title ?? "",
    subtitle: c.name,
    start_utc: s.startUtc,
    end_utc: s.endUtc,
    join_url: s.joinUrl ?? null,
    status: status as "SCHEDULED",
    attendance: {
      taken: !!marks && marks.some((m) => m.status),
      present,
      total: Math.max(marks?.length ?? 0, (c as { confirmedEnrolmentsCount?: number }).confirmedEnrolmentsCount ?? 0),
    },
  };
}

on("sessions", "GET", "/teach/schedule", async (_, { query = {}, signal }) => {
  const days = Number(query.days ?? 35) || 35;
  const from = Date.now() - 7 * 86_400_000;
  const to = from + days * 86_400_000;
  const items = [];
  for (const c of await myCohorts(signal)) {
    for (const s of c.sessions ?? []) {
      const at = new Date(s.startUtc).getTime();
      if (at < from || at > to) continue;
      items.push(toScheduleItem(s, c, null));
    }
  }
  return { items: items.sort((a, b) => a.start_utc.localeCompare(b.start_utc)) };
});

async function sessionDetail(id: string, signal?: AbortSignal) {
  const cohorts = await myCohorts(signal);
  const cohort = cohorts.find((c) => (c.sessions ?? []).some((s) => s.id === id));
  const session = cohort?.sessions?.find((s) => s.id === id);
  if (!cohort || !session) throw new ApiError(404, { code: "NOT_FOUND", message: "We couldn't find that session." });
  const { data } = await backend<unknown>(`/sessions/${encodeURIComponent(id)}/attendance`, { signal });
  const rows = attendanceRows(data);
  return {
    session: toScheduleItem(session, cohort, rows),
    roster: rows
      .map((r) => ({
        learner_id: r.learnerId ?? r.learner?.id ?? "",
        name: r.learner?.name ?? r.name ?? "Learner",
        status: fromBackendMark(r),
      }))
      .filter((r) => r.learner_id),
  };
}

on("sessions", "GET", "/sessions/{id}", async ({ id }, { signal }) => sessionDetail(id, signal));

on("sessions", "PUT", "/sessions/{id}/attendance", async ({ id }, { body }) => {
  const marks = (body as { marks: { learner_id: string; status: "PRESENT" | "LATE" | "ABSENT" }[] }).marks;
  await backend(`/sessions/${encodeURIComponent(id)}/attendance`, {
    method: "POST",
    body: {
      attendances: marks.map((m) => ({
        learnerId: m.learner_id,
        status: m.status === "ABSENT" ? "ABSENT" : "PRESENT",
        notes: m.status === "LATE" ? "LATE" : null,
      })),
    },
  });
  return sessionDetail(id);
});

/* ------------------------------ instructor hours ------------------------------ */

async function hoursFor(userId: string, signal?: AbortSignal) {
  const { data } = await backend<BackendHours>("/one-on-one/availability", { signal });
  return { availability: toAvailability(data, readNotice(userId)) };
}

on("sessions", "GET", "/teach/availability", async (_, { signal }) => {
  const { user } = await currentUser(signal);
  return hoursFor(user.id, signal);
});

on("sessions", "PUT", "/teach/availability", async (_, { body }) => {
  const { user } = await currentUser();
  const wanted = body as AvailabilityInput;
  await backend("/one-on-one/availability", { method: "PUT", body: toWeeklyBody(wanted) });
  const { data } = await backend<BackendHours>("/one-on-one/availability");
  const { remove, add } = diffExceptions(data.exceptions, toExceptions(wanted));
  for (const id of remove) {
    await backend(`/one-on-one/availability/exceptions/${encodeURIComponent(id)}`, { method: "DELETE" });
  }
  for (const e of add) {
    await backend("/one-on-one/availability/exceptions", { method: "POST", body: e });
  }
  writeNotice(user.id, wanted.notice_hours);
  return hoursFor(user.id);
});

/* ---------------------------------- payments ---------------------------------- */

on("enrolments", "GET", "/me/payments", async (_, { signal }) => {
  const { data } = await backend<BackendPayment[]>("/payments", { query: { limit: 100, sort: "createdAt:desc" }, signal });
  return { items: toLearnerPayments(data ?? []) };
});

on("enrolments", "GET", "/payments/{id}", async ({ id }, { signal }) => {
  const paymentId = id === LAST_PAYMENT ? lastCheckout() : id;
  if (!paymentId) throw new ApiError(404, { code: "NOT_FOUND", message: "We couldn't find that payment." });
  let { data } = await backend<BackendPayment>(`/payments/${encodeURIComponent(paymentId)}`, { signal });
  // Cohort seats are charged at once, so verify is safe there; booking holds must not be verified (see bookingById).
  const isHold = data.metadata?.type === "ONE_ON_ONE_BOOKING" || !!data.metadata?.bookingId;
  if (!isHold && ["pending", "processing"].includes(data.status)) {
    // Coming back from Stripe proves nothing; ask the backend to check with Stripe now.
    try {
      ({ data } = await backend<BackendPayment>(`/payments/${encodeURIComponent(data.reference)}/verify`, { method: "POST", signal }));
    } catch {
      /* keep the stored status; the page asks again */
    }
  }
  const detail = toPaymentDetail(data);
  const cohortId = detail.cohort_id;
  if (cohortId) {
    const [{ data: cohort }, { data: mine }] = await Promise.all([
      backend<BackendCohort>(`/cohorts/${encodeURIComponent(cohortId)}`, { signal }),
      backend<BackendEnrolment[]>("/enrolments/me", { query: { limit: 100 }, signal }),
    ]);
    const enrolment = (mine ?? []).find((e) => e.cohortId === cohortId && e.status === "CONFIRMED");
    detail.training_slug = cohort.trainingId;
    detail.enrolment = enrolment ? toLearnerEnrolment(enrolment).enrolment : null;
    if (enrolment) detail.payment.enrolment_id = detail.enrolment?.id ?? null;
  }
  return detail;
});

on("enrolments", "POST", "/checkout/sessions", async (_, { body }) => {
  const cohortId = (body as { cohort_id: string }).cohort_id;
  const { blocked } = await checkoutView(cohortId);
  if (blocked) throw new ApiError(409, { code: blocked, message: "You can't join this cohort right now." });
  const origin = window.location.origin;
  const { data } = await backend<{ freeEnrolment: boolean; payment?: BackendPayment & { checkoutUrl?: string } }>(
    `/cohorts/${encodeURIComponent(cohortId)}/checkout`,
    {
      method: "POST",
      body: { callbackUrl: `${origin}/checkout/return?payment_id=${LAST_PAYMENT}`, cancelUrl: `${origin}/checkout/cohort/${cohortId}` },
    },
  );
  if (data.freeEnrolment || !data.payment?.checkoutUrl) {
    // The backend enrolled for free; go straight to the learner's trainings.
    return { payment: toPayment({ ...(data.payment ?? FREE_PAYMENT), status: "succeeded" }), checkout_url: `${origin}/learn/trainings` };
  }
  rememberCheckout(data.payment.id);
  return { payment: toPayment(data.payment), checkout_url: data.payment.checkoutUrl };
});

on("admin", "GET", "/admin/payments", async (_, { query = {}, signal }) => {
  const page = Number(query.cursor ?? 1) || 1;
  const q = typeof query.q === "string" && query.q.trim() ? query.q.trim() : undefined;
  const { data, meta } = await backend<BackendPayment[]>("/payments", {
    query: { page, limit: 25, sort: "createdAt:desc", search: q ? `customerEmail:${q}` : undefined },
    signal,
  });
  const more = meta ? meta.page < meta.totalPages : false;
  return toAdminPage(data ?? [], meta?.total ?? data?.length ?? 0, more ? String(page + 1) : null, query.status as string | undefined);
});

on("admin", "POST", "/admin/payments/{id}/refund", async ({ id }, { body }) => {
  // The backend refunds money only; cancelling the seat isn't on it yet.
  const b = body as { amount: number; reason: string };
  const { data } = await backend<BackendPayment>(`/payments/${encodeURIComponent(id)}/refund`, {
    method: "POST",
    body: { amount: b.amount, reason: b.reason },
  });
  return { payment: toAdminRow(data) };
});

/* ------------------------------ one-on-one bookings ------------------------------ */

const viewerZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** Names for bookings: the training lists its instructors; learners are only ids. */
async function bookingPeople(list: BackendBooking[], me: { id: string; name: string; role: string }, signal?: AbortSignal) {
  const trainings = new Map<string, BackendTraining | null>();
  // Admins can read the user list; others only know their own name.
  const names = new Map<string, string>();
  if (me.role === "ADMIN") {
    try {
      for (const u of await allUsers(signal)) names.set(u.id, u.name);
    } catch {
      /* names stay generic */
    }
  }
  await Promise.all(
    [...new Set(list.map((b) => b.trainingId))].map(async (id) => {
      try {
        trainings.set(id, (await backend<BackendTraining>(`/trainings/${encodeURIComponent(id)}`, { signal })).data);
      } catch {
        trainings.set(id, null);
      }
    }),
  );
  return (b: BackendBooking): People => {
    const t = trainings.get(b.trainingId);
    const i = (t?.instructors ?? []).find((x) => (x.instructor?.id ?? x.instructorId) === b.instructorId);
    return {
      instructor: i ? { id: b.instructorId, name: i.instructor?.name ?? "Instructor", avatar_url: i.instructor?.profileImageUrl ?? null } : null,
      learnerName: b.learnerId === me.id ? me.name : (names.get(b.learnerId) ?? null),
    };
  };
}

async function bookingList(signal?: AbortSignal) {
  const [{ user }, { data }] = await Promise.all([
    currentUser(signal),
    backend<BackendBooking[]>("/one-on-one/bookings", { query: { timezone: viewerZone(), limit: 100 }, signal }),
  ]);
  const list = (data ?? []).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const people = await bookingPeople(list, user, signal);
  return { items: list.map((b) => toBooking(b, people(b))) };
}

async function bookingById(id: string, signal?: AbortSignal) {
  const [{ user }, { data }] = await Promise.all([
    currentUser(signal),
    backend<BackendBooking>(`/one-on-one/bookings/${encodeURIComponent(id)}`, { query: { timezone: viewerZone() }, signal }),
  ]);
  const people = (await bookingPeople([data], user, signal))(data);
  // Only the learner can read their payment.
  if (data.paymentId && data.learnerId === user.id) {
    // Until Stripe confirms the hold, the request isn't with the instructor yet.
    try {
      // Never call verify on a booking hold: on 29 Dec 2026 it marked an authorised (not yet
      // captured) hold as "failed", which then can't be captured. Read the stored status only.
      const { data: pay } = await backend<BackendPayment>(`/payments/${encodeURIComponent(data.paymentId)}`, { signal });
      people.paymentStatus = toPayment(pay).status;
    } catch {
      /* the booking status alone is enough to show */
    }
  }
  return toBooking(data, people);
}

on("sessions", "GET", "/trainings/{id}/slots", async ({ id }, { query = {}, signal }) => {
  const days = Math.min(60, Number(query.days ?? 28) || 28);
  const from = new Date();
  const to = new Date(from.getTime() + days * 86_400_000);
  const { data } = await backend<BackendSlots>("/one-on-one/slots", {
    query: {
      trainingId: id,
      instructorId: query.instructor_id as string,
      durationMinutes: Number(query.duration_min ?? 60),
      timezone: viewerZone(),
      fromUtc: from.toISOString(),
      toUtc: to.toISOString(),
    },
    signal,
  });
  return toSlots(data);
});

on("sessions", "GET", "/bookings/quote", async (_, { query = {}, signal }) => {
  const durationMin = Number(query.duration_min ?? 60);
  const training = await publishedTraining(query.training_id as string, signal);
  const link = (training.instructors ?? []).find((i) => (i.instructor?.id ?? i.instructorId) === query.instructor_id);
  const rate = link?.customRate && link.customRate > 0 ? link.customRate : training.pricing?.finalPrice;
  const currency = (training.pricing?.currency || "USD").toUpperCase();
  if (!rate) throw new ApiError(409, { code: "NO_PRICE", message: "This instructor hasn't set a price yet." });
  const perHour = toMinor(rate, currency);
  const total = Math.round((perHour * durationMin) / 60);
  return {
    breakdown: {
      currency,
      unit_price: { amount: perHour, currency, unit: "PER_HOUR" as const },
      quantity: 1,
      duration_min: durationMin,
      subtotal: total,
      discount: 0,
      tax: 0,
      total,
    },
    expiry_hours: 24,
  };
});

on("sessions", "POST", "/bookings", async (_, { body }) => {
  const b = body as { training_id: string; instructor_id: string; start_utc: string; duration_min: number; note: string | null };
  const origin = window.location.origin;
  const end = new Date(Date.parse(b.start_utc) + b.duration_min * 60_000).toISOString();
  const { data } = await backend<{ id: string; payment?: BackendPayment & { checkoutUrl?: string } }>("/one-on-one/bookings", {
    method: "POST",
    body: {
      trainingId: b.training_id,
      instructorId: b.instructor_id,
      startUtc: b.start_utc,
      endUtc: end,
      learnerNotes: b.note,
      callbackUrl: `${origin}/learn/bookings`,
      cancelUrl: `${origin}/trainings/${b.training_id}?cancelled=1`,
    },
  });
  const booking = await bookingById(data.id);
  return { booking, checkout_url: data.payment?.checkoutUrl ?? `${origin}/learn/bookings/${data.id}` };
});

on("sessions", "GET", "/me/bookings", async (_, { signal }) => bookingList(signal));
on("sessions", "GET", "/teach/bookings", async (_, { signal }) => bookingList(signal));
on("admin", "GET", "/admin/bookings", async (_, { signal }) => bookingList(signal));
on("sessions", "GET", "/bookings/{id}", async ({ id }, { signal }) => ({ booking: await bookingById(id, signal) }));

on("sessions", "POST", "/bookings/{id}/{action}", async ({ id, action }, { body }) => {
  const current = await bookingById(id);
  const call = toResponse(action, (body ?? {}) as Record<string, unknown>, current.duration_min);
  if (!call) {
    throw new ApiError(501, { code: "NOT_AVAILABLE", message: "Rescheduling and cancelling sessions are coming soon." });
  }
  try {
    await backend(`/one-on-one/bookings/${encodeURIComponent(id)}/${call.who}-response`, { method: "POST", body: call.body });
  } catch (err) {
    // Their capture errors name Stripe internals; say what it means for the person instead.
    if (err instanceof ApiError && err.status === 400 && /payment|capture|stripe/i.test(err.message)) {
      throw new ApiError(409, {
        code: "PAYMENT_NOT_READY",
        message: "The learner's payment hasn't been confirmed yet, so this session can't be accepted right now. Try again later, or decline the request.",
      });
    }
    throw err;
  }
  return { booking: await bookingById(id) };
});
