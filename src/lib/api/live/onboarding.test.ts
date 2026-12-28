import { beforeEach, describe, expect, it } from "vitest";
import { OnboardingState } from "@/lib/api/schemas/onboarding";
import { rememberFile } from "./files";
import { missingSteps, readDraft, saveStep, toState, toSubmitBody, writeDraft, type Draft } from "./onboarding";

const user = { name: "Kemi Ade", timezone: "Africa/Lagos" };
const file = (id: string, purpose: "ID_DOCUMENT" | "CREDENTIAL" | "AVATAR") => ({
  id,
  purpose,
  name: `${id}.pdf`,
  content_type: "application/pdf",
  size_bytes: 10,
  scan_status: "CLEAN" as const,
  url: `https://files.test/${id}`,
});

beforeEach(() => window.localStorage.clear());

describe("instructor onboarding", () => {
  it("keeps steps in the browser and submits them as one request", () => {
    rememberFile(file("f-id", "ID_DOCUMENT"));
    rememberFile(file("f-cert", "CREDENTIAL"));
    let d: Draft = { sections: {}, completed_steps: [] };
    d = saveStep(d, "profile", { name: "Kemi Ade", avatar_file_id: null, timezone: "Africa/Lagos", country: "NG", headline: "ICAN audit tutor", bio: "x".repeat(90) });
    d = saveStep(d, "expertise", { category_ids: ["c1"], subjects: ["Audit"], qualifications: [{ title: "ACA", institution: "ICAN", year: 2015 }] });
    d = saveStep(d, "verification", { id_document_file_id: "f-id", credential_file_ids: ["f-cert"] });
    expect(missingSteps("INSTRUCTOR", d)).toEqual(["payout", "availability"]);
    d = saveStep(d, "availability", { timezone: "Africa/Lagos", weekly: [{ weekday: 2, start: "18:00", end: "20:00" }] });
    d = { ...d, completed_steps: [...d.completed_steps, "payout"] };
    expect(missingSteps("INSTRUCTOR", d)).toEqual([]);

    const state = OnboardingState.parse(toState("INSTRUCTOR", "IN_PROGRESS", d, user));
    expect(state.sections.verification?.id_document?.name).toBe("f-id.pdf");
    expect(state.sections.payout?.status).toBe("COMPLETE");

    expect(toSubmitBody("INSTRUCTOR", d)).toMatchObject({
      headline: "ICAN audit tutor",
      country: "NG",
      teachingCategories: ["c1"],
      qualifications: [{ qualification: "ACA", awardedBy: "ICAN", year: 2015 }],
      credentialUrls: [
        { credentialUrl: "https://files.test/f-id", documentType: "PHOTO_ID" },
        { credentialUrl: "https://files.test/f-cert", documentType: "CERTIFICATE" },
      ],
      availabilities: [{ dayOfWeek: "TUESDAY", startTime: "18:00", endTime: "20:00" }],
      termsVersion: expect.any(String),
    });
  });
});

describe("instructor documents", () => {
  const base = (): Draft => {
    let d: Draft = { sections: {}, completed_steps: [] };
    d = saveStep(d, "verification", { id_document_file_id: "f-id", credential_file_ids: ["f-cert"] });
    return d;
  };

  it("sends private uploads (no URL) as download links by storage key", () => {
    rememberFile({ ...file("f-id", "ID_DOCUMENT"), url: null }, "private/id-documents/a b.png");
    rememberFile({ ...file("f-cert", "CREDENTIAL"), url: null }, "private/credentials/c.pdf");
    const body = toSubmitBody("INSTRUCTOR", base()) as { credentialUrls: { credentialUrl: string; documentType: string }[] };
    expect(body.credentialUrls).toHaveLength(2);
    expect(body.credentialUrls[0].documentType).toBe("PHOTO_ID");
    expect(body.credentialUrls[0].credentialUrl).toMatch(/\/files\/download\?key=private%2Fid-documents%2Fa%20b\.png$/);
  });

  it("asks for the photo ID again when this browser doesn't know the file", () => {
    expect(() => toSubmitBody("INSTRUCTOR", base())).toThrow(/photo ID again/);
  });
});

describe("learner onboarding", () => {
  it("survives a reload and maps goals and background", () => {
    let d = saveStep({ sections: {}, completed_steps: [] }, "goals", {
      learning_goals: "Pass ICAN Skills in May.",
      interest_category_ids: ["c1"],
      topics: ["audit"],
    });
    d = saveStep(d, "background", { education_level: "UNDERGRADUATE", exam_target_date: "2027-05-10" });
    writeDraft("u1", d);
    const again = readDraft("u1");
    expect(again.completed_steps).toEqual(["goals", "background"]);
    expect(OnboardingState.parse(toState("LEARNER", "IN_PROGRESS", again, user)).sections.goals?.topics).toEqual(["audit"]);
    expect(toSubmitBody("LEARNER", again)).toMatchObject({
      learningGoals: ["Pass ICAN Skills in May."],
      areasOfInterest: ["c1", "audit"],
      educationLevel: "UNDERGRADUATE",
      targetExamDate: "2027-05-10",
    });
  });
});
