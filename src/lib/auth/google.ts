import { BACKEND_URL } from "@/lib/api/live/backend";
import { EMAIL_CODES as LIVE_AUTH } from "./email-codes";

const MOCKING = process.env.NEXT_PUBLIC_API_MOCKING === "on";

/**
 * Google sign-in is a full-page redirect (ONB-1):
 *   app → GET {api}/auth/google/start?role&next → Google → backend callback (sets the session cookie)
 *   → {app}/auth/google/callback?next=… (or ?error=CODE)
 * With mocks on there is no backend to redirect through, so the callback page fakes the round trip.
 */
export function googleSignInUrl(role: "LEARNER" | "INSTRUCTOR", next: string | null) {
  // Live backend: its own Google route, which returns to /auth/google/callback with tokens.
  // It takes no role or next yet, so new Google accounts start as learners.
  if (LIVE_AUTH) return `${BACKEND_URL}/login/google`;
  const params = new URLSearchParams({ role });
  if (next) params.set("next", next);
  if (MOCKING) {
    params.set("mock", "1");
    return `/auth/google/callback?${params}`;
  }
  // Neither demo data nor live sign-in: nowhere to send the person, so say so on the login page.
  return `/login?error=GOOGLE_SIGN_IN_FAILED`;
}
