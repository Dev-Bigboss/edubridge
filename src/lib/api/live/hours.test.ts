import { describe, expect, it } from "vitest";
import { AvailabilityInput } from "@/lib/api/schemas/bookings";
import { diffExceptions, toAvailability, toExceptions, toWeeklyBody, type BackendHours } from "./hours";

// Shape as returned by GET /one-on-one/availability on 28 Dec 2026.
const live: BackendHours = {
  timezone: "Africa/Lagos",
  availabilities: [{ dayOfWeek: "MONDAY", startTime: "17:00", endTime: "20:00" }],
  exceptions: [
    { id: "e1", exceptionDate: "2027-01-20", type: "OVERRIDE", startTime: "14:00", endTime: "15:00" },
    { id: "e2", exceptionDate: "2027-01-20", type: "OVERRIDE", startTime: "09:00", endTime: "11:00" },
    { id: "e3", exceptionDate: "2027-01-21", type: "BLOCKED", startTime: null, endTime: null },
  ],
};

describe("instructor hours", () => {
  it("reads weekly windows and groups exceptions by date", () => {
    const a = AvailabilityInput.parse(toAvailability(live, 12));
    expect(a.weekly).toEqual([{ weekday: 1, start: "17:00", end: "20:00" }]);
    expect(a.overrides).toEqual([
      { date: "2027-01-20", ranges: [{ start: "09:00", end: "11:00" }, { start: "14:00", end: "15:00" }] },
      { date: "2027-01-21", ranges: [] },
    ]);
    expect(a.notice_hours).toBe(12);
  });

  it("writes weekly hours and only changes the exceptions that differ", () => {
    const a = toAvailability(live, 24);
    a.overrides = [{ date: "2027-01-20", ranges: [{ start: "09:00", end: "11:00" }] }, { date: "2027-02-01", ranges: [] }];
    expect(toWeeklyBody(a)).toEqual({ timezone: "Africa/Lagos", availabilities: [{ dayOfWeek: "MONDAY", startTime: "17:00", endTime: "20:00" }] });
    const { remove, add } = diffExceptions(live.exceptions, toExceptions(a));
    expect(remove.sort()).toEqual(["e1", "e3"]);
    expect(add).toEqual([{ exceptionDate: "2027-02-01", type: "BLOCKED", startTime: null, endTime: null }]);
  });
});
