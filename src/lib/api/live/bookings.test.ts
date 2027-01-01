import { describe, expect, it } from "vitest";
import { Booking, SlotsResponse } from "@/lib/api/schemas/bookings";
import { toBooking, toResponse, toSlots, type BackendBooking } from "./bookings";

// As returned by GET /one-on-one/bookings on 28 Dec 2026 (test booking).
const live: BackendBooking = {
  id: "5af42eab",
  trainingId: "96c2961a",
  instructorId: "ac120a45",
  learnerId: "83788636",
  status: "PENDING_INSTRUCTOR",
  startUtc: "2027-01-04T10:00:00.000Z",
  endUtc: "2027-01-04T11:00:00.000Z",
  proposedStartUtc: null,
  proposedEndUtc: null,
  learnerNotes: "TEST booking",
  instructorResponseNote: null,
  joinUrl: null,
  paymentId: "9bb4c8e0",
  frozenAmount: 11000,
  currency: "USD",
  expiresAt: "2026-12-29T19:49:34.577Z",
  respondedAt: null,
  training: { id: "96c2961a", title: "1:1 CFA & Financial Modeling Mentoring" },
  createdAt: "2026-12-28T22:49:35.284Z",
};
const people = { instructor: { id: "ac120a45", name: "Prof. Marcus Sterling" }, learnerName: "James Daniel" };

describe("live bookings", () => {
  it("maps a pending request with its held amount", () => {
    const b = Booking.parse(toBooking(live, people));
    expect(b).toMatchObject({
      status: "PENDING_INSTRUCTOR",
      duration_min: 60,
      instructor: { name: "Prof. Marcus Sterling" },
      learner: { name: "James Daniel" },
      expires_at: "2026-12-29T19:49:34.577Z",
      payment_status: "AUTHORISED",
      breakdown: { total: 11000, unit_price: { amount: 11000, unit: "PER_HOUR" } },
    });
  });

  it("shows a booking that isn't paid yet as confirming the card (1 Jan 2027)", () => {
    const b = Booking.parse(toBooking({ ...live, status: "PENDING_PAYMENT" }, { ...people, paymentStatus: null }));
    expect(b).toMatchObject({ status: "DRAFT", payment_status: "PENDING" });
  });

  it("shows an instructor's alternative time and the join link once accepted", () => {
    const proposed = Booking.parse(
      toBooking({ ...live, status: "RESCHEDULE_PROPOSED", proposedStartUtc: "2027-01-05T10:00:00.000Z", proposedEndUtc: "2027-01-05T11:00:00.000Z", respondedAt: "2026-12-29T08:00:00.000Z", instructorResponseNote: "Tuesday works better" }, people),
    );
    expect(proposed.status).toBe("COUNTER_PROPOSED");
    expect(proposed.proposal).toEqual({ start_utc: "2027-01-05T10:00:00.000Z", end_utc: "2027-01-05T11:00:00.000Z", note: "Tuesday works better" });
    const accepted = Booking.parse(toBooking({ ...live, status: "ACCEPTED", joinUrl: "https://meet.example/x", respondedAt: "2026-12-29T08:00:00.000Z" }, people));
    expect(accepted).toMatchObject({ meeting_url: "https://meet.example/x", payment_status: "CAPTURED", expires_at: null });
  });

  it("reads slots and turns our actions into their response bodies", () => {
    const slots = SlotsResponse.parse(
      toSlots({ instructorTimezone: "Europe/London", durationMinutes: 60, slots: [{ startUtc: "2027-01-04T10:00:00.000Z", endUtc: "2027-01-04T11:00:00.000Z" }] }),
    );
    expect(slots).toEqual({ instructor_timezone: "Europe/London", duration_min: 60, slots: ["2027-01-04T10:00:00.000Z"] });
    expect(toResponse("propose", { start_utc: "2027-01-05T10:00:00.000Z" }, 90)?.body).toMatchObject({
      action: "PROPOSE_ALTERNATIVE",
      proposedEndUtc: "2027-01-05T11:30:00.000Z",
    });
    expect(toResponse("accept-proposal", {}, 60)).toEqual({ who: "learner", body: { action: "ACCEPT" } });
    expect(toResponse("cancel", {}, 60)).toBeNull();
  });
});
