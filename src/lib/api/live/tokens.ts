/**
 * Session tokens for the live backend, which issues bearer tokens rather than httpOnly cookies.
 * The access token lives in memory only. The refresh token and the role hints from sign-in are
 * kept in localStorage so a reload stays signed in. Interim until the backend sets cookies
 * (docs/backend-start-reminders.md).
 */

const KEY = "edubridge.live.session.v1";
/** Refresh tokens we keep past this are dropped even if the backend would still accept them. */
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export type SessionHints = {
  roles: string[];
  learnerOnboardingStatus?: string | null;
  instructorApprovalStatus?: string | null;
};

type Stored = { refreshToken: string; hints: SessionHints; savedAt: number };

let accessToken: string | null = null;

export function getAccessToken() {
  return accessToken;
}

function read(): Stored | null {
  try {
    const raw = typeof window === "undefined" ? null : window.localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Stored;
    if (!parsed.refreshToken || Date.now() - parsed.savedAt > MAX_AGE_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

function write(value: Stored | null) {
  try {
    if (value) window.localStorage.setItem(KEY, JSON.stringify(value));
    else window.localStorage.removeItem(KEY);
  } catch {
    /* storage blocked: the session just won't survive a reload */
  }
}

export function getRefreshToken() {
  return read()?.refreshToken ?? null;
}

export function getHints(): SessionHints | null {
  return read()?.hints ?? null;
}

export function saveSession(tokens: { accessToken: string; refreshToken: string }, hints?: SessionHints) {
  accessToken = tokens.accessToken;
  const keep = hints ?? read()?.hints ?? { roles: [] };
  write({ refreshToken: tokens.refreshToken, hints: keep, savedAt: Date.now() });
}

export function clearSession() {
  accessToken = null;
  write(null);
}

/** After onboarding is submitted: the backend's next sign-in will say the same. */
export function updateHints(patch: Partial<SessionHints>) {
  const current = read();
  if (current) write({ ...current, hints: { ...current.hints, ...patch } });
}

/** Reads claims from a JWT without verifying it (the backend verifies; we only want role hints). */
export function jwtClaims(token: string): Record<string, unknown> {
  try {
    const part = token.split(".")[1] ?? "";
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="));
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/**
 * Google sign-in hands tokens back in the callback URL (query or #fragment). Roles come from the
 * token's claims when present; the next sign-in response corrects them otherwise.
 */
export function adoptTokensFromUrl(href: string): boolean {
  const url = new URL(href);
  const params = new URLSearchParams(url.hash.replace(/^#/, ""));
  url.searchParams.forEach((v, k) => params.set(k, v));
  const access = params.get("accessToken") ?? params.get("access_token");
  const refreshToken = params.get("refreshToken") ?? params.get("refresh_token");
  if (!access || !refreshToken) return false;
  const claims = jwtClaims(access);
  const roles = Array.isArray(claims.roles) ? claims.roles.map((r) => (typeof r === "string" ? r : String((r as { name?: string }).name ?? ""))) : [];
  saveSession(
    { accessToken: access, refreshToken },
    {
      roles,
      learnerOnboardingStatus: typeof claims.learnerOnboardingStatus === "string" ? claims.learnerOnboardingStatus : null,
      instructorApprovalStatus: typeof claims.instructorApprovalStatus === "string" ? claims.instructorApprovalStatus : null,
    },
  );
  return true;
}
