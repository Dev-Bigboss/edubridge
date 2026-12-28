import { describe, expect, it } from "vitest";
import { AdminUserDetail } from "@/lib/api/schemas/admin-users";
import { Category, TrainingResponse } from "@/lib/api/schemas/catalog";
import { PricingRule } from "@/lib/api/schemas/pricing";
import { sampleTraining } from "./fixtures";
import {
  categoryFields,
  isCategoryRule,
  toAdminTraining,
  toAdminUserRow,
  toCategory,
  toCategoryBody,
  toOnboardingSections,
  toPricingRule,
  toRuleBody,
  toTrainingBody,
  SUMMARY_KEY,
  type BackendUser,
} from "./admin";
import { toDetail, type BackendTraining } from "./trainings";

const training = sampleTraining as unknown as BackendTraining;

describe("categories", () => {
  it("reads both our field list and the backend's older key/type map", () => {
    expect(categoryFields({ fields: { topicTags: "array", examCode: "string" } })).toEqual([
      { key: "topic_tags", label: "Topic tags", type: "TAGS", required: false },
      { key: "exam_code", label: "Exam code", type: "TEXT", required: false },
    ]);
    const ours = [{ key: "exam_body", label: "Exam body", type: "SELECT" as const, required: true, options: ["ICAN"] }];
    const saved = toCategoryBody({ name: "Exams", metadata_fields: ours });
    expect(saved).toEqual({ name: "Exams", metadataConfig: { fields: ours } });
    const cat = Category.parse(toCategory({ id: "c1", name: "Exams", description: null, active: true, metadataConfig: saved.metadataConfig }));
    expect(cat.metadata_fields).toEqual(ours);
  });
});

describe("admin trainings", () => {
  it("maps a backend training to our admin shape and back, keeping the summary", () => {
    const res = TrainingResponse.parse({ training: toAdminTraining(training) });
    expect(res.training).toMatchObject({ status: "PUBLISHED", instructors: [{ name: "Sola Taiwo", custom_rate: { amount: 500000 } }] });
    // INSTRUCTOR_RATE is not an override.
    expect(res.training.price_override).toBeNull();

    const body = toTrainingBody({ ...res.training, summary: "Pass ACCA FR on the first try.", thumbnail_file_id: null, instructors: [{ instructor_id: "i1", custom_rate: null }] });
    expect(body.metadata[SUMMARY_KEY]).toBe("Pass ACCA FR on the first try.");
    expect(body).toMatchObject({ modalityId: training.modalityId, instructors: [{ instructorId: "i1", customRate: null }], pricing: null });

    const back = toAdminTraining({ ...training, metadata: body.metadata });
    expect(back.summary).toBe("Pass ACCA FR on the first try.");
    expect(back.metadata).not.toHaveProperty(SUMMARY_KEY);
    expect(toDetail({ ...training, metadata: body.metadata }, []).details).toEqual([]);
  });
});

describe("users", () => {
  const applicant: BackendUser = {
    id: "u9",
    name: "Kemi Ade",
    email: "kemi@example.com",
    timezone: "Africa/Lagos",
    roles: [{ name: "USER" }, { name: "INSTRUCTOR" }],
    isEmailVerified: true,
    instructorProfile: {
      headline: "ICAN tutor",
      bio: "Ten years teaching.",
      country: "ng",
      teachingCategories: ["c1"],
      subjects: ["Audit"],
      qualifications: [{ qualification: "ACA", awardedBy: "ICAN", year: 2015 }],
      availabilities: [{ dayOfWeek: "TUESDAY", startTime: "18:00:00", endTime: "20:00:00" }],
      approvalStatus: "PENDING_APPROVAL",
    },
    createdAt: "2026-12-01T00:00:00Z",
  };

  it("shows an applicant's details for review", () => {
    const detail = AdminUserDetail.parse({
      user: toAdminUserRow(applicant),
      onboarding: toOnboardingSections(applicant),
      stats: { enrolments: 0, trainings_taught: 0, payments_total: 0 },
      history: [],
    });
    expect(detail.user).toMatchObject({ role: "INSTRUCTOR", approval_status: "PENDING", onboarding_status: "COMPLETED" });
    expect(detail.onboarding).toMatchObject({
      profile: { country: "NG", headline: "ICAN tutor" },
      expertise: { qualifications: [{ title: "ACA", institution: "ICAN", year: 2015 }] },
      availability: { weekly: [{ weekday: 2, start: "18:00", end: "20:00" }] },
    });
  });

  it("treats BACKOFFICE as admin and unverified email as pending", () => {
    expect(toAdminUserRow({ id: "a", name: "A", email: "a@x.co", roles: [{ name: "BACKOFFICE" }] }).role).toBe("ADMIN");
    expect(toAdminUserRow({ id: "b", name: "B", email: "b@x.co", isEmailVerified: false }).status).toBe("PENDING_VERIFICATION");
  });
});

describe("pricing rules", () => {
  it("lists only category and format rules", () => {
    const rule = { id: "r1", modalityId: "m1", categoryId: "c1", price: 4500, currency: "usd", unit: "PER_SEAT", effectiveFrom: "2026-12-01T00:00:00Z", effectiveTo: null };
    expect(isCategoryRule(rule)).toBe(true);
    expect(isCategoryRule({ ...rule, trainingId: "t1" })).toBe(false);
    expect(PricingRule.parse(toPricingRule(rule))).toMatchObject({ amount: 450000, currency: "USD" });
  });

  it("sends prices back in whole units", () => {
    const body = toRuleBody({ modality_id: "m1", category_id: "c1", unit: "PER_HOUR", amount: 11050, currency: "USD", effective_from: "2027-01-01" });
    expect(body.price).toBe(110.5);
  });
});

describe("applicant documents", () => {
  it("shows their linked documents as the ID and credentials", () => {
    const sections = toOnboardingSections({
      id: "u9",
      name: "Kemi",
      email: "k@x.co",
      roles: [{ name: "INSTRUCTOR" }],
      instructorProfile: {
        approvalStatus: "PENDING_APPROVAL",
        credentialUrls: [
          { credentialUrl: "https://files.test/ids/passport.pdf?sig=1", documentType: "PASSPORT" },
          { credentialUrl: "https://files.test/certs/aca.jpg", documentType: "CERTIFICATE" },
        ],
      },
    });
    const parsed = AdminUserDetail.parse({
      user: toAdminUserRow({ id: "u9", name: "Kemi", email: "k@x.co", roles: [{ name: "INSTRUCTOR" }] }),
      onboarding: sections,
      stats: { enrolments: 0, trainings_taught: 0, payments_total: 0 },
      history: [],
    });
    expect(parsed.onboarding?.verification?.id_document).toMatchObject({ name: "passport.pdf", content_type: "application/pdf" });
    expect(parsed.onboarding?.verification?.credentials.map((c) => c.name)).toEqual(["aca.jpg"]);
  });
});

describe("sparse profiles", () => {
  it("still loads when an applicant or learner filled in little", () => {
    const row = (roles: string[]) => toAdminUserRow({ id: "u", name: "N", email: "n@x.co", roles: roles.map((name) => ({ name })) });
    const parse = (u: BackendUser) =>
      AdminUserDetail.parse({ user: toAdminUserRow(u), onboarding: toOnboardingSections(u), stats: { enrolments: 0, trainings_taught: 0, payments_total: 0 }, history: [] });
    expect(row(["USER"]).role).toBe("LEARNER");
    expect(parse({ id: "a", name: "A", email: "a@x.co", roles: [{ name: "INSTRUCTOR" }], instructorProfile: { approvalStatus: "DRAFT" } }).onboarding).toMatchObject({ expertise: null });
    expect(parse({ id: "b", name: "B", email: "b@x.co", learnerProfile: { learningGoals: [], areasOfInterest: [], educationLevel: "phd" } }).onboarding).toMatchObject({ goals: null, background: null });
  });
});
