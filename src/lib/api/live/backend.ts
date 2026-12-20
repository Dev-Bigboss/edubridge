import { ApiError } from "@/lib/api/client-error";
import { clearSession, getAccessToken, getRefreshToken, saveSession } from "./tokens";

/**
 * Low-level calls to the live backend (edu-lms). Its envelope is
 * `{ status, message, data, meta }` and its errors are `{ error: { code, message: string[] } }`;
 * this file unwraps the first and turns the second into our ApiError shape.
 */

export const BACKEND_URL = (process.env.NEXT_PUBLIC_BACKEND_URL ?? "").replace(/\/$/, "");

export type Page = { page: number; limit: number; total: number; totalPages: number };
export type Envelope<T> = { data: T; meta: Page | null };

type Opts = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  signal?: AbortSignal;
  /** Send the bearer token. Default true; public routes can skip it. */
  auth?: boolean;
};

export async function backend<T>(path: string, opts: Opts = {}): Promise<Envelope<T>> {
  const res = await send(path, opts);
  if (res.status === 401 && opts.auth !== false && (await refresh())) {
    return parse<T>(await send(path, opts));
  }
  return parse<T>(res);
}

async function send(path: string, opts: Opts): Promise<Response> {
  const url = new URL(`${BACKEND_URL}${path}`);
  for (const [k, v] of Object.entries(opts.query ?? {})) {
    if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
  }
  const headers: Record<string, string> = { Accept: "application/json" };
  const form = typeof FormData !== "undefined" && opts.body instanceof FormData;
  // The browser sets the multipart boundary itself.
  if (opts.body !== undefined && !form) headers["Content-Type"] = "application/json";
  const token = opts.auth === false ? null : getAccessToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    return await fetch(url, {
      method: opts.method ?? "GET",
      headers,
      body: opts.body === undefined ? undefined : form ? (opts.body as FormData) : JSON.stringify(opts.body),
      signal: opts.signal,
    });
  } catch (err) {
    if ((err as Error)?.name === "AbortError") throw err;
    throw new ApiError(0, {
      code: "NETWORK_ERROR",
      message: "We couldn't reach EduBridge. Check your connection and try again.",
    });
  }
}

async function parse<T>(res: Response): Promise<Envelope<T>> {
  if (res.status === 204) return { data: undefined as T, meta: null };
  const body: unknown = await res.json().catch(() => undefined);
  if (!res.ok) throw toApiError(res.status, body);
  // Some list routes (e.g. GET /categories per the docs) return a bare array.
  if (body && typeof body === "object" && "data" in body) {
    const b = body as { data: T; meta?: Page | null };
    return { data: b.data, meta: b.meta ?? null };
  }
  return { data: body as T, meta: null };
}

export function toApiError(status: number, body: unknown): ApiError {
  const err = (body as { error?: { message?: unknown; name?: string } } | undefined)?.error;
  const raw = Array.isArray(err?.message) ? err.message.filter((m): m is string => typeof m === "string") : [];
  // Only validation and conflict messages describe the problem. Their 401, 404 and 500 texts are
  // jokes ("The truth is out there", "Houston, we have a problem."), not something to show.
  const useTheirs = (status === 400 || status === 409 || status === 422 || status === 429) && raw.length > 0;
  const message = useTheirs ? raw.join(" ") : fallbackMessage(status);
  return new ApiError(status, { code: codeFor(status), message });
}

function codeFor(status: number) {
  if (status === 400 || status === 422) return "VALIDATION_FAILED";
  if (status === 401) return "UNAUTHENTICATED";
  if (status === 403) return "FORBIDDEN";
  if (status === 404) return "NOT_FOUND";
  if (status === 409) return "CONFLICT";
  if (status === 429) return "RATE_LIMITED";
  if (status >= 500) return "SERVER_ERROR";
  return "REQUEST_FAILED";
}

function fallbackMessage(status: number) {
  if (status === 401) return "Please sign in to continue.";
  if (status === 403) return "You don't have access to this.";
  if (status === 404) return "We couldn't find that.";
  if (status >= 500) return "Something went wrong on our side. Please try again.";
  return "That request didn't go through. Please try again.";
}

let refreshing: Promise<boolean> | null = null;

/** One refresh at a time; concurrent 401s share it. */
export function refresh(): Promise<boolean> {
  refreshing ??= (async () => {
    const refreshToken = getRefreshToken();
    if (!refreshToken) return false;
    try {
      const res = await send("/refresh", { method: "POST", body: { refreshToken }, auth: false });
      if (!res.ok) {
        clearSession();
        return false;
      }
      const { data } = await parse<{ accessToken: string; refreshToken: string }>(res);
      saveSession(data);
      return true;
    } catch {
      return false;
    }
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}
