import { LIVE_MODULES, liveEnabled } from "@/lib/api/live/routes";

/**
 * The live backend emails 6-digit codes for email confirmation, password reset and sign-in,
 * where our demo emails links (and uses an authenticator app for sign-in). Screens ask for a
 * code when sign-in runs on the live backend.
 */
export const EMAIL_CODES = liveEnabled() && LIVE_MODULES.has("auth");
