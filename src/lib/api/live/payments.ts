import type { AdminPaymentPage, AdminPaymentRow, Payment, PaymentDetail } from "@/lib/api/schemas/payments";

/**
 * Payments on the live backend (/payments), shaped as in its docs (28 Dec 2026). Amounts are
 * integers in minor units. It has no price breakdown, receipt number or card label yet, so the
 * whole amount is shown as one seat and those fields stay empty.
 */

export type BackendPaymentStatus =
  | "pending"
  | "authorized"
  | "processing"
  | "succeeded"
  | "failed"
  | "canceled"
  | "voided"
  | "partially_refunded"
  | "refunded";

export type BackendPayment = {
  id: string;
  reference: string;
  provider: string;
  amount: number;
  currency: string;
  status: BackendPaymentStatus;
  customerEmail: string;
  userId?: string | null;
  description?: string | null;
  metadata?: Record<string, string | number | boolean> | null;
  paidAt?: string | null;
  refundedAmount?: number;
  createdAt?: string | null;
};

const STATUS: Record<BackendPaymentStatus, Payment["status"]> = {
  pending: "PENDING",
  processing: "PENDING",
  authorized: "AUTHORISED",
  succeeded: "CAPTURED",
  failed: "FAILED",
  canceled: "VOIDED",
  voided: "VOIDED",
  partially_refunded: "PARTIALLY_REFUNDED",
  refunded: "REFUNDED",
};

const meta = (p: BackendPayment, ...keys: string[]) => {
  for (const k of keys) {
    const v = p.metadata?.[k];
    if (typeof v === "string" && v) return v;
  }
  return null;
};

export function toPayment(p: BackendPayment): Payment {
  const currency = (p.currency || "USD").toUpperCase();
  const amount = Math.max(1, Math.round(p.amount));
  return {
    id: p.id,
    learner_id: p.userId ?? "",
    enrolment_id: meta(p, "enrolmentId", "enrollmentId"),
    booking_id: meta(p, "bookingId"),
    description: p.description?.trim() || "EduBridge payment",
    breakdown: {
      currency,
      unit_price: { amount, currency, unit: "PER_SEAT" },
      quantity: 1,
      duration_min: null,
      subtotal: amount,
      discount: 0,
      tax: 0,
      total: amount,
    },
    status: STATUS[p.status] ?? "PENDING",
    method: null,
    failure_message: null,
    refunded_amount: Math.max(0, Math.round(p.refundedAmount ?? 0)),
    created_at: p.createdAt ?? p.paidAt ?? new Date(0).toISOString(),
    captured_at: p.paidAt ?? null,
    receipt_number: null,
    receipt_url: null,
  };
}

/** Learners don't see abandoned attempts (PAY-6). */
export const toLearnerPayments = (list: BackendPayment[]) =>
  list.map(toPayment).filter((p) => p.status !== "VOIDED");

export function toAdminRow(p: BackendPayment): AdminPaymentRow {
  return {
    ...toPayment(p),
    // The backend only gives the payer's email.
    learner: { id: p.userId ?? "", name: p.customerEmail, email: p.customerEmail },
    enrolment_status: null,
    cohort_id: meta(p, "cohortId"),
  };
}

const ADMIN_VISIBLE = new Set<Payment["status"]>(["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED", "FAILED"]);

/** Admin list: payments that reached the gateway, with sums over what this page holds. */
export function toAdminPage(list: BackendPayment[], total: number, nextCursor: string | null, status?: string): AdminPaymentPage {
  const items = list.map(toAdminRow).filter((r) => ADMIN_VISIBLE.has(r.status) && (!status || r.status === status));
  const captured = items.filter((r) => r.status !== "FAILED").reduce((s, r) => s + r.breakdown.total, 0);
  const refunded = items.reduce((s, r) => s + r.refunded_amount, 0);
  return { items, next_cursor: nextCursor, total, sums: { captured, refunded } };
}

export function toPaymentDetail(p: BackendPayment): PaymentDetail {
  return {
    payment: toPayment(p),
    enrolment: null,
    cohort_id: meta(p, "cohortId"),
    training_slug: meta(p, "trainingSlug", "trainingId") ?? "",
  };
}

/**
 * Stripe sends the learner back to one fixed URL, so the return page asks for the "last" payment
 * and this tab remembers which one it started.
 */
export const LAST_PAYMENT = "last";
const LAST_KEY = "edubridge.live.checkout.v1";

export function rememberCheckout(paymentId: string) {
  try {
    window.sessionStorage.setItem(LAST_KEY, JSON.stringify({ id: paymentId, at: Date.now() }));
    window.localStorage.setItem(LAST_KEY, JSON.stringify({ id: paymentId, at: Date.now() }));
  } catch {
    /* storage blocked: the return page will show "we couldn't find that payment" */
  }
}

export function lastCheckout(): string | null {
  for (const store of [window.sessionStorage, window.localStorage]) {
    try {
      const v = JSON.parse(store.getItem(LAST_KEY) ?? "null") as { id: string; at: number } | null;
      // Checkout links last about a day.
      if (v && Date.now() - v.at < 24 * 3600_000) return v.id;
    } catch {
      /* try the next store */
    }
  }
  return null;
}

/** Placeholder when the backend enrols for free without a payment record. */
export const FREE_PAYMENT: BackendPayment = {
  id: "free",
  reference: "free",
  provider: "none",
  amount: 1,
  currency: "USD",
  status: "succeeded",
  customerEmail: "",
};
