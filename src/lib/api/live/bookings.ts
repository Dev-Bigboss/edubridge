import type { Booking } from "@/lib/api/schemas/bookings";
import type { PaymentStatus } from "@/lib/domain/enums";

/**
 * One-on-one bookings on the live backend (/one-on-one/...), shaped as it returned them on
 * 28 Dec 2026 (PENDING_PAYMENT added 1 Jan 2027: created but not yet paid, hidden from instructors). Amounts on bookings and payments are minor units (frozenAmount 11000 = $110.00).
 * It has no timeline, cancellation policy or reschedule, and only ids for people, so names come
 * from the training's instructor list and the signed-in user.
 */

export type BackendBookingStatus = "PENDING_PAYMENT" | "PENDING_INSTRUCTOR" | "RESCHEDULE_PROPOSED" | "ACCEPTED" | "DECLINED" | "CANCELLED" | "EXPIRED";

export type BackendBooking = {
  id: string;
  trainingId: string;
  instructorId: string;
  learnerId: string;
  status: BackendBookingStatus;
  startUtc: string;
  endUtc: string;
  proposedStartUtc: string | null;
  proposedEndUtc: string | null;
  learnerNotes: string | null;
  instructorResponseNote: string | null;
  joinUrl: string | null;
  paymentId: string | null;
  frozenAmount: number;
  currency: string;
  expiresAt: string | null;
  respondedAt: string | null;
  training?: { id: string; title: string } | null;
  createdAt: string;
  updatedAt?: string | null;
};

export type BackendSlots = {
  instructorTimezone: string;
  durationMinutes: number;
  price?: { amount: number; currency: string; unit: string } | null;
  slots: { startUtc: string; endUtc: string }[];
};

const STATUS: Record<BackendBookingStatus, Booking["status"]> = {
  PENDING_PAYMENT: "DRAFT",
  PENDING_INSTRUCTOR: "PENDING_INSTRUCTOR",
  RESCHEDULE_PROPOSED: "COUNTER_PROPOSED",
  ACCEPTED: "ACCEPTED",
  DECLINED: "DECLINED",
  CANCELLED: "CANCELLED",
  EXPIRED: "EXPIRED",
};

/** Money held while waiting, taken on acceptance, released otherwise. */
const PAYMENT: Record<BackendBookingStatus, PaymentStatus> = {
  PENDING_PAYMENT: "PENDING",
  PENDING_INSTRUCTOR: "AUTHORISED",
  RESCHEDULE_PROPOSED: "AUTHORISED",
  ACCEPTED: "CAPTURED",
  DECLINED: "VOIDED",
  CANCELLED: "VOIDED",
  EXPIRED: "VOIDED",
};

/** Shown until the backend publishes its cancellation rules (OTO-9). */
const DEFAULT_POLICY: Booking["policy"] = {
  learner_tiers: [
    { min_hours_before: 48, refund_percent: 100 },
    { min_hours_before: 24, refund_percent: 50 },
    { min_hours_before: 0, refund_percent: 0 },
  ],
  instructor_refund_percent: 100,
};

const minutes = (start: string, end: string) => Math.max(1, Math.round((Date.parse(end) - Date.parse(start)) / 60_000));

export type People = {
  instructor: { id: string; name: string; avatar_url?: string | null; headline?: string | null } | null;
  learnerName: string | null;
  paymentStatus?: PaymentStatus | null;
};

export function toBooking(b: BackendBooking, people: People): Booking {
  const duration = minutes(b.startUtc, b.endUtc);
  const currency = (b.currency || "USD").toUpperCase();
  const total = Math.max(0, Math.round(b.frozenAmount));
  const perHour = Math.max(1, Math.round((total * 60) / duration));
  const timeline: Booking["timeline"] = [{ at: b.createdAt, actor: "LEARNER", event: "REQUESTED", note: b.learnerNotes }];
  if (b.respondedAt && b.status !== "PENDING_INSTRUCTOR") {
    const event =
      b.status === "ACCEPTED" ? "ACCEPTED" : b.status === "DECLINED" ? "DECLINED" : b.status === "RESCHEDULE_PROPOSED" ? "TIME_PROPOSED" : b.status;
    timeline.push({ at: b.respondedAt, actor: b.status === "EXPIRED" ? "SYSTEM" : "INSTRUCTOR", event, note: b.instructorResponseNote });
  }
  return {
    id: b.id,
    status: STATUS[b.status] ?? "PENDING_INSTRUCTOR",
    training: { id: b.trainingId, slug: b.trainingId, title: b.training?.title ?? "One-on-one session" },
    instructor: {
      id: b.instructorId,
      name: people.instructor?.name ?? "Your instructor",
      avatar_url: people.instructor?.avatar_url ?? null,
      headline: people.instructor?.headline ?? null,
    },
    learner: { id: b.learnerId, name: people.learnerName ?? "Learner" },
    start_utc: b.startUtc,
    end_utc: b.endUtc,
    duration_min: duration,
    note: b.learnerNotes,
    expires_at: b.status === "PENDING_INSTRUCTOR" || b.status === "RESCHEDULE_PROPOSED" ? b.expiresAt : null,
    proposal:
      b.status === "RESCHEDULE_PROPOSED" && b.proposedStartUtc && b.proposedEndUtc
        ? { start_utc: b.proposedStartUtc, end_utc: b.proposedEndUtc, note: b.instructorResponseNote }
        : null,
    reschedule: null,
    meeting_url: b.status === "ACCEPTED" ? b.joinUrl : null,
    breakdown: {
      currency,
      unit_price: { amount: perHour, currency, unit: "PER_HOUR" },
      quantity: 1,
      duration_min: duration,
      subtotal: total,
      discount: 0,
      tax: 0,
      total,
    },
    policy: DEFAULT_POLICY,
    cancellation: null,
    payment_id: b.paymentId ?? "",
    payment_status: people.paymentStatus ?? PAYMENT[b.status] ?? "PENDING",
    timeline,
    created_at: b.createdAt,
  };
}

export function toSlots(s: BackendSlots) {
  return {
    instructor_timezone: s.instructorTimezone,
    duration_min: s.durationMinutes,
    slots: s.slots.map((x) => x.startUtc),
  };
}

/** Our actions on their two response routes. Reschedule and cancel aren't on the backend yet. */
export function toResponse(action: string, body: Record<string, unknown>, durationMin: number) {
  switch (action) {
    case "accept":
      return { who: "instructor" as const, body: { action: "ACCEPT", note: (body.note as string) ?? null, ...(body.meeting_url ? { joinUrl: body.meeting_url } : {}) } };
    case "decline":
      return { who: "instructor" as const, body: { action: "DECLINE", note: (body.reason as string) ?? (body.note as string) ?? null } };
    case "propose": {
      const start = body.start_utc as string;
      const end = new Date(Date.parse(start) + durationMin * 60_000).toISOString();
      return { who: "instructor" as const, body: { action: "PROPOSE_ALTERNATIVE", proposedStartUtc: start, proposedEndUtc: end, note: (body.note as string) ?? null } };
    }
    case "accept-proposal":
      return { who: "learner" as const, body: { action: "ACCEPT" } };
    case "decline-proposal":
      return { who: "learner" as const, body: { action: "DECLINE" } };
    default:
      return null;
  }
}
