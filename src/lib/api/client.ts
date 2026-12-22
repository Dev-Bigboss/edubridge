import type { z } from "zod";

/**
 * Single entry point for data. Two sources, nothing else:
 * - Live backend (NEXT_PUBLIC_BACKEND_URL): only the documented endpoints, through the adapter in
 *   src/lib/api/live/routes.ts, for modules listed in NEXT_PUBLIC_LIVE_MODULES.
 * - Demo data (NEXT_PUBLIC_API_MOCKING=on): answered inside the browser by MSW at DEMO_API_URL,
 *   an address on this app that no server handles. Nothing is sent over the network.
 * Anything else answers 501 "not available yet" without a request.
 */

/** Where demo requests are addressed. Same origin, so they never leave the browser. */
export const DEMO_API_URL = `${typeof window === "undefined" ? "http://localhost" : window.location.origin}/demo-api`;
/** @deprecated Kept for imports; same as DEMO_API_URL. */
export const API_BASE_URL = DEMO_API_URL;

export { ApiError, type ApiErrorBody } from "./client-error";
import { ApiError, type ApiErrorBody } from "./client-error";
import { matchLive } from "./live/routes";

type RequestOptions<T> = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  /** Validates the response so contract drift fails loudly in dev instead of rendering garbage. */
  schema?: z.ZodType<T>;
  idempotencyKey?: string;
  signal?: AbortSignal;
};

const MOCKING = process.env.NEXT_PUBLIC_API_MOCKING === "on";

/** Whether a call has anywhere to go: a documented live endpoint, or demo data. */
export function isAvailable(method: string, path: string) {
  return MOCKING || matchLive(method, path) !== null;
}

/** Errors for features the live backend doesn't have yet. */
export const notAvailable = () =>
  new ApiError(501, { code: "NOT_AVAILABLE", message: "This part of EduBridge is coming soon." });
let releaseGate: (ok: boolean) => void = () => {};
const mockGate = new Promise<boolean>((resolve) => (releaseGate = resolve));

/**
 * Mock mode only: requests wait here until the MSW worker is intercepting, so a click that
 * beats the worker's start-up isn't sent to a real backend. Released by msw-starter with
 * whether the worker started (and by the Vitest setup, where msw/node is already listening).
 */
export const releaseMockGate = (ok = true) => releaseGate(ok);

export async function api<T = unknown>(path: string, opts: RequestOptions<T> = {}): Promise<T> {
  // Modules switched to the live backend go through the adapter (src/lib/api/live/routes.ts).
  const live = matchLive(opts.method ?? "GET", path.startsWith("/") ? path : `/${path}`);
  if (live) {
    const data = await live({ body: opts.body, query: opts.query, signal: opts.signal });
    return opts.schema ? opts.schema.parse(data) : (data as T);
  }
  if (!MOCKING) {
    throw notAvailable();
  }
  // With mocking on, nothing may reach a real backend: if the worker didn't start, fail here.
  if (MOCKING && !(await mockGate)) {
    throw new ApiError(503, { code: "MOCKS_UNAVAILABLE", message: "The demo data didn't load. Reload the page to try again." });
  }
  const url = new URL(`${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`);
  for (const [k, v] of Object.entries(opts.query ?? {})) {
    if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
  }

  const headers: Record<string, string> = { Accept: "application/json" };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;

  let res: Response;
  try {
    res = await fetch(url, {
      method: opts.method ?? "GET",
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      credentials: "include",
      signal: opts.signal,
    });
  } catch (err) {
    if ((err as Error)?.name === "AbortError") throw err;
    throw new ApiError(0, {
      code: "NETWORK_ERROR",
      message: "We couldn't reach EduBridge. Check your connection and try again.",
    });
  }

  if (res.status === 204) return undefined as T;

  const data: unknown = await res.json().catch(() => undefined);

  if (!res.ok) {
    throw new ApiError(res.status, isErrorBody(data) ? data : fallbackError(res.status));
  }

  return opts.schema ? opts.schema.parse(data) : (data as T);
}

function isErrorBody(data: unknown): data is ApiErrorBody {
  return typeof data === "object" && data !== null && "code" in data && "message" in data;
}

function fallbackError(status: number): ApiErrorBody {
  if (status === 401) return { code: "UNAUTHENTICATED", message: "Please sign in to continue." };
  if (status === 403) return { code: "FORBIDDEN", message: "You don't have access to this." };
  if (status === 404) return { code: "NOT_FOUND", message: "We couldn't find that." };
  if (status >= 500) return { code: "SERVER_ERROR", message: "Something went wrong on our side. Please try again." };
  return { code: "REQUEST_FAILED", message: "That request didn't go through. Please try again." };
}

export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}
