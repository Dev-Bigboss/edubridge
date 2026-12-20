import { ApiError } from "@/lib/api/client-error";
import { BACKEND_URL, backend, refresh } from "./backend";
import { searchCatalog } from "@/lib/domain/catalog";
import type { CatalogSort } from "@/lib/api/schemas/catalog";
import { toCard, toDetail, toLearnerEnrolment, toNotification, toPublicCohort, visibleCohorts, type BackendCohort, type BackendTraining } from "./trainings";
import { clearSession, getAccessToken, getHints, getRefreshToken, saveSession, type SessionHints } from "./tokens";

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
  const { data } = await backend<Partial<TokenData> & { requires2FA?: boolean; mfaToken?: string }>("/login", {
    method: "POST",
    body,
    auth: false,
  });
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

type BackendCategory = { id: string; name: string; description: string | null; active: boolean };
type BackendModality = { id: string; code: string; name: string; active: boolean };

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

on("catalog", "GET", "/catalog/categories", async (_, { signal }) => {
  const { data } = await backend<BackendCategory[]>("/categories", { signal, auth: false });
  return {
    items: data.map((c) => ({
      id: c.id,
      name: c.name,
      slug: slugify(c.name),
      description: c.description,
      active: c.active,
      // The backend's metadataConfig has no agreed shape yet, so no extra fields are shown.
      metadata_fields: [],
    })),
  };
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
