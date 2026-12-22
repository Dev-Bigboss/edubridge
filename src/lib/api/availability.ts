import { isAvailable } from "./client";

/**
 * Pages whose data isn't on the live backend's API docs yet. Each names the endpoint the page
 * needs first; when that endpoint is available (demo data on, or the module goes live), the page
 * shows as normal. Otherwise the shell shows "Coming soon" and the nav marks the item.
 */
type Rule = { prefix: string; probe: [method: string, path: string] };

const RULES: Rule[] = [
  // Learner
  { prefix: "/learn/bookings", probe: ["GET", "/me/bookings"] },
  { prefix: "/learn/book", probe: ["GET", "/me/bookings"] },
  { prefix: "/learn/payments", probe: ["GET", "/me/payments"] },
  { prefix: "/learn/messages", probe: ["GET", "/me/conversations"] },
  { prefix: "/learn/recordings", probe: ["GET", "/me/recordings"] },
  { prefix: "/learn/resources", probe: ["GET", "/me/resources"] },
  { prefix: "/learn/feedback", probe: ["GET", "/me/feedback"] },
  { prefix: "/learn/cohorts", probe: ["GET", "/cohorts/x/space"] },
  { prefix: "/receipts", probe: ["GET", "/payments/x"] },
  { prefix: "/checkout/return", probe: ["GET", "/payments/x"] },
  { prefix: "/mock-gateway", probe: ["GET", "/payments/x"] },
  // Instructor
  { prefix: "/teach/requests", probe: ["GET", "/teach/bookings"] },
  { prefix: "/teach/availability", probe: ["GET", "/teach/availability"] },
  { prefix: "/teach/recordings", probe: ["GET", "/teach/recordings"] },
  { prefix: "/teach/resources", probe: ["GET", "/teach/resources"] },
  { prefix: "/teach/trainings", probe: ["GET", "/teach/trainings"] },
  { prefix: "/teach/earnings", probe: ["GET", "/teach/earnings"] },
  { prefix: "/teach/messages", probe: ["GET", "/me/conversations"] },
  { prefix: "/teach/cohorts", probe: ["GET", "/cohorts/x/space"] },
  // Admin
  { prefix: "/admin/bookings", probe: ["GET", "/admin/bookings"] },
  { prefix: "/admin/payments", probe: ["GET", "/admin/payments"] },
  { prefix: "/admin/rubrics", probe: ["GET", "/admin/rubrics"] },
  { prefix: "/admin/payouts", probe: ["GET", "/admin/payouts"] },
  { prefix: "/admin/moderation", probe: ["GET", "/admin/message-reports"] },
  { prefix: "/admin/reports", probe: ["GET", "/admin/dashboard"] },
  { prefix: "/admin/audit-log", probe: ["GET", "/admin/audit-log"] },
  { prefix: "/admin/settings", probe: ["GET", "/admin/settings"] },
];

const matches = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

/** True when this page has to wait for the backend. */
export function comingSoon(pathname: string): boolean {
  const rule = RULES.find((r) => matches(pathname, r.prefix));
  return !!rule && !isAvailable(...rule.probe);
}
