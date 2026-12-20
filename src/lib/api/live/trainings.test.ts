import { describe, expect, it } from "vitest";
import { CatalogPage, PublicCohortResponse, PublicTrainingResponse } from "@/lib/api/schemas/catalog";
import { sampleTraining } from "./fixtures";
import { scheduleOf, summaryOf, toCard, toDetail, toPrice, toPublicCohort, type BackendCohort, type BackendTraining } from "./trainings";

const training = sampleTraining as unknown as BackendTraining;

const cohort: BackendCohort = {
  id: "coh-1",
  trainingId: training.id,
  name: "January evenings",
  startDate: "2027-01-11",
  endDate: "2027-02-05",
  enrolmentDeadline: "2027-01-08T23:59:00.000Z",
  capacity: 20,
  status: "OPEN",
  confirmedEnrolmentsCount: 4,
  sessions: [
    { id: "s2", startUtc: "2027-01-13T17:00:00.000Z", endUtc: "2027-01-13T18:30:00.000Z" },
    { id: "s1", startUtc: "2027-01-11T17:00:00.000Z", endUtc: "2027-01-11T18:30:00.000Z" },
  ],
};

describe("training translators", () => {
  it("turns a real backend record into a card our catalogue schema accepts", () => {
    const card = toCard(training);
    const page = CatalogPage.parse({ items: [card], next_cursor: null, total: 1, facets: { instructors: [], languages: ["en"] } });
    expect(page.items[0]).toMatchObject({
      slug: training.id,
      category: { name: "Professional Exam", slug: "professional-exam" },
      modality: { code: "COHORT" },
      instructors: [{ name: "Sola Taiwo" }],
      from_price: { amount: 5000, currency: "USD", unit: "PER_SEAT" },
    });
  });

  it("builds the detail page with visible cohorts only", () => {
    const hidden = { ...cohort, id: "coh-draft", status: "DRAFT" };
    const res = PublicTrainingResponse.parse({ training: toDetail(training, [hidden, cohort]) });
    expect(res.training.cohorts.map((c) => c.id)).toEqual(["coh-1"]);
    expect(res.training.next_start_date).toBe("2027-01-11");
    // Cohort trainings show no per-instructor price.
    expect(res.training.instructors[0].price).toBeNull();
  });

  it("reads the weekly pattern off dated sessions", () => {
    expect(scheduleOf(cohort.sessions)).toEqual({
      schedule: { weekdays: ["MON", "WED"], start_time: "17:00", duration_min: 90, timezone: "UTC" },
      first: "2027-01-11T17:00:00.000Z",
    });
    const res = PublicCohortResponse.parse({ cohort: toPublicCohort(cohort, training), training: toCard(training) });
    expect(res.cohort).toMatchObject({ session_count: 2, enrolled_count: 4, instructor: { name: "Sola Taiwo" } });
  });

  it("treats free or zero prices as no price, and shortens summaries", () => {
    expect(toPrice({ basePrice: 0, finalPrice: 0, currency: "usd", unit: "PER_SEAT", isFree: true })).toBeNull();
    expect(toPrice({ basePrice: 10, finalPrice: 12.4, currency: "usd", unit: "WEIRD" })).toEqual({ amount: 12, currency: "USD", unit: "PER_SEAT" });
    expect(summaryOf("First line. Second line.")).toBe("First line.");
    expect(summaryOf("x".repeat(200))).toHaveLength(160);
  });
});
