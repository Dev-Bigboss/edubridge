import { LEARNER_STEPS, INSTRUCTOR_STEPS } from "@/lib/api/schemas/onboarding";
import { LEGAL_VERSIONS } from "@/lib/legal/versions";
import { ApiError } from "@/lib/api/client-error";
import { fileById, fileLink } from "./files";

/**
 * Our onboarding saves step by step (ONB-2, ONB-3, ONB-6). The backend takes everything in one
 * POST. Until it stores drafts, each step is kept in this browser and sent on "Submit".
 */

type Role = "LEARNER" | "INSTRUCTOR";
type Sections = Record<string, unknown>;
export type Draft = { sections: Sections; completed_steps: string[] };

const key = (userId: string) => `edubridge.live.onboarding.v1.${userId}`;

export function readDraft(userId: string): Draft {
  try {
    const raw = window.localStorage.getItem(key(userId));
    if (raw) return JSON.parse(raw) as Draft;
  } catch {
    /* fall through to an empty draft */
  }
  return { sections: {}, completed_steps: [] };
}

export function writeDraft(userId: string, draft: Draft) {
  try {
    window.localStorage.setItem(key(userId), JSON.stringify(draft));
  } catch {
    /* storage blocked: steps must be redone after a reload */
  }
}

export function clearDraft(userId: string) {
  try {
    window.localStorage.removeItem(key(userId));
  } catch {
    /* nothing to clear */
  }
}

export const stepsFor = (role: Role): readonly string[] => (role === "LEARNER" ? LEARNER_STEPS : INSTRUCTOR_STEPS);

/** What the step screens read back: stored inputs, with file ids turned into files. */
export function toState(role: Role, status: string, draft: Draft, user: { name: string; timezone: string }) {
  const s = draft.sections as Record<string, Record<string, unknown> | undefined>;
  const p = s.profile;
  const v = s.verification;
  return {
    role,
    status,
    completed_steps: draft.completed_steps.filter((x) => stepsFor(role).includes(x)),
    sections: {
      profile: p
        ? {
            name: (p.name as string) ?? user.name,
            avatar: fileById(p.avatar_file_id as string | null),
            timezone: (p.timezone as string) ?? user.timezone,
            country: (p.country as string) ?? null,
            ...(role === "INSTRUCTOR" && { headline: (p.headline as string) ?? "", bio: (p.bio as string) ?? "" }),
          }
        : null,
      ...(role === "LEARNER"
        ? { goals: s.goals ?? null, background: s.background ?? null }
        : {
            expertise: s.expertise ?? null,
            verification: v
              ? {
                  id_document: fileById(v.id_document_file_id as string),
                  credentials: ((v.credential_file_ids as string[]) ?? []).map((id) => fileById(id)).filter((f) => f !== null),
                }
              : null,
            payout: { status: draft.completed_steps.includes("payout") ? ("COMPLETE" as const) : ("NOT_STARTED" as const) },
            availability: s.availability ?? null,
          }),
    },
  };
}

export function saveStep(draft: Draft, step: string, body: unknown): Draft {
  return {
    sections: { ...draft.sections, [step]: body },
    completed_steps: [...new Set([...draft.completed_steps, step])],
  };
}

export function missingSteps(role: Role, draft: Draft) {
  return stepsFor(role).filter((s) => !draft.completed_steps.includes(s));
}

const DAYS = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"];
const fileUrl = (id: unknown) => fileLink(id as string);

/** The single request the backend wants, built from the saved steps. */
export function toSubmitBody(role: Role, draft: Draft) {
  const s = draft.sections as Record<string, Record<string, unknown>>;
  const p = s.profile ?? {};
  const common = {
    country: p.country,
    timezone: p.timezone,
    profileImageUrl: fileUrl(p.avatar_file_id),
    termsVersion: LEGAL_VERSIONS.terms,
    privacyVersion: LEGAL_VERSIONS.privacy,
  };
  if (role === "LEARNER") {
    const g = s.goals ?? {};
    const b = s.background ?? {};
    return {
      ...common,
      learningGoals: [String(g.learning_goals ?? "").trim()].filter(Boolean),
      // Category ids and free topics both describe interests.
      areasOfInterest: [...((g.interest_category_ids as string[]) ?? []), ...((g.topics as string[]) ?? [])],
      educationLevel: (b.education_level as string) ?? null,
      targetExamDate: (b.exam_target_date as string) ?? null,
    };
  }
  const e = s.expertise ?? {};
  const v = s.verification ?? {};
  const a = s.availability ?? {};
  const docs = [
    { id: v.id_document_file_id, type: "PHOTO_ID" },
    ...((v.credential_file_ids as string[]) ?? []).map((id) => ({ id, type: "CERTIFICATE" })),
  ];
  const photoId = fileUrl(v.id_document_file_id);
  if (!photoId) {
    // The file list lives in the browser that uploaded it; another browser or cleared storage loses it.
    throw new ApiError(422, {
      code: "ONBOARDING_INCOMPLETE",
      message: "Please upload your photo ID again in the verification step, then submit.",
      field_errors: { steps: ["verification"] },
    });
  }
  return {
    ...common,
    headline: p.headline,
    bio: p.bio,
    teachingCategories: e.category_ids ?? [],
    subjects: e.subjects ?? [],
    qualifications: ((e.qualifications as { title: string; institution: string; year: number }[]) ?? []).map((q) => ({
      qualification: q.title,
      awardedBy: q.institution,
      year: Number(q.year),
    })),
    credentialUrls: docs
      .map((d) => ({ credentialUrl: fileUrl(d.id), documentType: d.type }))
      .filter((d): d is { credentialUrl: string; documentType: string } => !!d.credentialUrl),
    availabilities: ((a.weekly as { weekday: number; start: string; end: string }[]) ?? []).map((w) => ({
      dayOfWeek: DAYS[w.weekday - 1],
      startTime: w.start,
      endTime: w.end,
    })),
    // Payouts aren't on the backend yet.
    payoutAccount: null,
  };
}
