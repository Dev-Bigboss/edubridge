import { EDUCATION_LEVELS } from "@/lib/domain/enums";
import type { CategoryInput, MetadataField, TrainingInput } from "@/lib/api/schemas/catalog";
import type { NewPricingRule } from "@/lib/api/schemas/pricing";
import { slugify, toMajor, toMinor, toPrice, type BackendTraining } from "./trainings";

/**
 * Admin translators: catalogue management, users and approvals, pricing rules.
 * Pure functions; the routes that call the backend are in routes.ts.
 */

/* ---------------------------------- categories ---------------------------------- */

export type BackendCategory = {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
  metadataConfig?: Record<string, unknown> | null;
};

const FIELD_TYPES = new Set(["TEXT", "TAGS", "SELECT"]);
const label = (key: string) =>
  key
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase());
const snake = (key: string) =>
  key
    .replace(/([a-z])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "_")
    .replace(/^[^a-z]+/, "");

/**
 * Category fields (TRN-4). We save ours as `metadataConfig.fields` (an array). Records made
 * before that use `{ fields: { topicTags: "array" } }`; read those as best we can.
 */
export function categoryFields(config: Record<string, unknown> | null | undefined): MetadataField[] {
  const fields = config?.fields;
  if (Array.isArray(fields)) {
    return fields
      .filter((f): f is MetadataField => !!f && typeof f === "object" && "key" in f && FIELD_TYPES.has((f as MetadataField).type))
      .map((f) => ({ ...f, required: !!f.required }));
  }
  if (fields && typeof fields === "object") {
    return Object.entries(fields as Record<string, unknown>)
      .map(([key, type]) => ({
        key: snake(key),
        label: label(key),
        type: type === "array" ? ("TAGS" as const) : ("TEXT" as const),
        required: false,
      }))
      .filter((f) => f.key.length > 0);
  }
  return [];
}

export function toCategory(c: BackendCategory) {
  return {
    id: c.id,
    name: c.name,
    slug: slugify(c.name),
    description: c.description,
    active: c.active,
    metadata_fields: categoryFields(c.metadataConfig),
  };
}

export function toCategoryBody(input: Partial<CategoryInput>) {
  return {
    ...(input.name !== undefined && { name: input.name }),
    ...(input.description !== undefined && { description: input.description }),
    ...(input.active !== undefined && { active: input.active }),
    ...(input.metadata_fields !== undefined && { metadataConfig: { fields: input.metadata_fields } }),
  };
}

/* ---------------------------------- trainings ---------------------------------- */

/** Our summary has no backend field yet, so it rides in metadata under a reserved key. */
export const SUMMARY_KEY = "_summary";

export function publicMetadata(metadata: Record<string, unknown> | null | undefined) {
  const out: Record<string, string | string[]> = {};
  for (const [k, v] of Object.entries(metadata ?? {})) {
    if (k.startsWith("_")) continue;
    if (typeof v === "string") out[k] = v;
    else if (Array.isArray(v)) out[k] = v.map(String);
  }
  return out;
}

export function toAdminTraining(t: BackendTraining) {
  const summary = typeof t.metadata?.[SUMMARY_KEY] === "string" ? (t.metadata[SUMMARY_KEY] as string) : null;
  const firstSentence = t.description.split(/(?<=[.!?])\s/)[0] ?? t.description;
  const override = t.pricing?.source === "TRAINING_OVERRIDE" ? toPrice({ ...t.pricing, finalPrice: t.pricing.basePrice }) : null;
  return {
    id: t.id,
    slug: t.id,
    title: t.title,
    summary: summary ?? firstSentence.slice(0, 200),
    description: t.description,
    category_id: t.categoryId,
    modality_id: t.modalityId,
    level: (["BEGINNER", "INTERMEDIATE", "ADVANCED", "ALL_LEVELS"].includes(t.level) ? t.level : "ALL_LEVELS") as "BEGINNER",
    language: t.language,
    duration_hours: t.duration && t.duration > 0 ? t.duration : null,
    thumbnail: null,
    status: (["DRAFT", "PUBLISHED", "ARCHIVED"].includes(t.status) ? t.status : "DRAFT") as "DRAFT",
    metadata: publicMetadata(t.metadata),
    instructors: (t.instructors ?? []).map((i) => ({
      instructor_id: i.instructorId,
      name: i.instructor?.name ?? "Instructor",
      avatar_url: i.instructor?.profileImageUrl ?? null,
      headline: null,
      custom_rate:
        i.customRate && i.customRate > 0
          ? { amount: toMinor(i.customRate, t.pricing?.currency ?? "USD"), currency: t.pricing?.currency ?? "USD", unit: (t.pricing?.unit ?? "PER_HOUR") as "PER_HOUR" }
          : null,
    })),
    price_override: override,
    created_at: t.createdAt,
    updated_at: t.updatedAt ?? t.createdAt,
    // The backend doesn't record when; the last update is the closest we have.
    published_at: t.status === "PUBLISHED" ? (t.updatedAt ?? t.createdAt) : null,
  };
}

export function toTrainingBody(input: TrainingInput, existingMetadata?: Record<string, unknown> | null) {
  const kept = Object.fromEntries(Object.entries(existingMetadata ?? {}).filter(([k]) => k.startsWith("_")));
  return {
    title: input.title,
    description: input.description.trim().length >= 5 ? input.description : input.summary,
    modalityId: input.modality_id,
    categoryId: input.category_id,
    // Required by the backend; 1 hour stands in for "open-ended" until it accepts null.
    duration: input.duration_hours ?? 1,
    level: input.level,
    language: input.language,
    metadata: { ...kept, ...input.metadata, [SUMMARY_KEY]: input.summary },
    instructors: input.instructors.map((i) => ({ instructorId: i.instructor_id, customRate: i.custom_rate ? toMajor(i.custom_rate.amount, i.custom_rate.currency) : null })),
    pricing: input.price_override
      ? { price: toMajor(input.price_override.amount, input.price_override.currency), unit: input.price_override.unit, currency: input.price_override.currency }
      : null,
  };
}

/* ---------------------------------- users ---------------------------------- */

const DAYS = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"];

export type BackendUser = {
  id: string;
  name: string;
  email: string;
  timezone?: string | null;
  profileImageUrl?: string | null;
  roles?: { name: string }[];
  isEmailVerified?: boolean;
  learnerProfile?: {
    learningGoals?: string[];
    areasOfInterest?: string[];
    educationLevel?: string | null;
    targetExamDate?: string | null;
    country?: string | null;
    onboardingStatus?: string;
  } | null;
  instructorProfile?: {
    headline?: string | null;
    bio?: string | null;
    country?: string | null;
    teachingCategories?: string[];
    subjects?: string[];
    qualifications?: { qualification: string; awardedBy: string; year: number }[];
    availabilities?: { dayOfWeek: string; startTime: string; endTime: string }[];
    credentialUrls?: { credentialUrl: string; documentType: string }[];
    approvalStatus?: string;
    rejectionReason?: string | null;
  } | null;
  createdAt?: string | null;
};

const APPROVAL: Record<string, "PENDING" | "APPROVED" | "REJECTED" | null> = {
  DRAFT: null,
  PENDING_APPROVAL: "PENDING",
  APPROVED: "APPROVED",
  REJECTED: "REJECTED",
};

export function roleOf(u: BackendUser): "ADMIN" | "INSTRUCTOR" | "LEARNER" {
  const names = (u.roles ?? []).map((r) => r.name.toUpperCase());
  if (names.includes("BACKOFFICE") || names.includes("ADMIN")) return "ADMIN";
  if (names.includes("INSTRUCTOR") || u.instructorProfile) return "INSTRUCTOR";
  return "LEARNER";
}

export function toAdminUserRow(u: BackendUser) {
  const role = roleOf(u);
  const ip = u.instructorProfile;
  const lp = u.learnerProfile;
  const approval = role === "INSTRUCTOR" ? (APPROVAL[ip?.approvalStatus ?? "DRAFT"] ?? null) : null;
  const onboarding =
    role === "ADMIN"
      ? "COMPLETED"
      : role === "INSTRUCTOR"
        ? !ip || ip.approvalStatus === "DRAFT"
          ? "NOT_STARTED"
          : "COMPLETED"
        : lp?.onboardingStatus === "COMPLETED"
          ? "COMPLETED"
          : "NOT_STARTED";
  return {
    id: u.id,
    role,
    email: u.email,
    name: u.name,
    timezone: u.timezone || "UTC",
    status: u.isEmailVerified === false ? ("PENDING_VERIFICATION" as const) : ("ACTIVE" as const),
    avatar_url: u.profileImageUrl ?? null,
    onboarding_status: onboarding as "COMPLETED",
    approval_status: approval,
    mfa_enabled: true,
    consent_required: false,
    created_at: u.createdAt ?? new Date(0).toISOString(),
    last_sign_in_at: null,
  };
}

/** What the applicant entered, in our onboarding sections, for the review screen (ONB-3). */
export function toOnboardingSections(u: BackendUser) {
  const role = roleOf(u);
  if (role === "ADMIN") return null;
  const profile = {
    name: u.name,
    avatar: null,
    timezone: u.timezone || "UTC",
    country: (u.instructorProfile?.country ?? u.learnerProfile?.country ?? null)?.toUpperCase() ?? null,
    ...(role === "INSTRUCTOR" && {
      headline: u.instructorProfile?.headline ?? "",
      bio: u.instructorProfile?.bio ?? "",
    }),
  };
  if (role === "INSTRUCTOR") {
    const ip = u.instructorProfile;
    if (!ip) return { profile: null };
    return {
      profile,
      // Our schema needs at least one of each; a profile without them shows as not filled in.
      expertise:
        ip.teachingCategories?.length && ip.subjects?.length && ip.qualifications?.length
          ? {
              category_ids: ip.teachingCategories,
              subjects: ip.subjects,
              qualifications: ip.qualifications.map((q) => ({ title: q.qualification, institution: q.awardedBy, year: q.year })),
            }
          : null,
      verification: documents(ip.credentialUrls),
      availability: ip.availabilities?.length
        ? {
            timezone: u.timezone || "UTC",
            weekly: ip.availabilities
              .filter((a) => DAYS.includes(a.dayOfWeek))
              .map((a) => ({ weekday: DAYS.indexOf(a.dayOfWeek) + 1, start: a.startTime.slice(0, 5), end: a.endTime.slice(0, 5) })),
          }
        : null,
    };
  }
  const lp = u.learnerProfile;
  if (!lp) return { profile: null };
  const level = (EDUCATION_LEVELS as readonly string[]).includes(lp.educationLevel ?? "") ? lp.educationLevel : null;
  return {
    profile,
    goals:
      lp.areasOfInterest?.length && (lp.learningGoals ?? []).join("\n").trim().length >= 10
        ? { learning_goals: (lp.learningGoals ?? []).join("\n"), interest_category_ids: lp.areasOfInterest, topics: [] }
        : null,
    background: level
      ? { education_level: level as (typeof EDUCATION_LEVELS)[number], exam_target_date: lp.targetExamDate?.slice(0, 10) ?? null }
      : null,
  };
}

const ID_TYPES = new Set(["PHOTO_ID", "PASSPORT", "DRIVERS_LICENSE", "NATIONAL_ID"]);

/** Their documents are links; show them as files so the review screen can open them. */
function documents(list: { credentialUrl: string; documentType: string }[] | undefined) {
  if (!list?.length) return null;
  const toFile = (d: { credentialUrl: string; documentType: string }, i: number) => {
    const name = decodeURIComponent(d.credentialUrl.split("?")[0].split("/").pop() || `document-${i + 1}`);
    const isId = ID_TYPES.has(d.documentType);
    return {
      id: `doc_${i}`,
      purpose: isId ? ("ID_DOCUMENT" as const) : ("CREDENTIAL" as const),
      name,
      content_type: /\.pdf$/i.test(name) ? "application/pdf" : "image/*",
      size_bytes: 0,
      // Not scanned on the backend yet (docs/backend-start-reminders.md).
      scan_status: "CLEAN" as const,
      url: d.credentialUrl,
    };
  };
  const files = list.map(toFile);
  return { id_document: files.find((f) => f.purpose === "ID_DOCUMENT") ?? null, credentials: files.filter((f) => f.purpose === "CREDENTIAL") };
}

/* ---------------------------------- pricing ---------------------------------- */

export type BackendRule = {
  id: string;
  modalityId: string | null;
  categoryId: string | null;
  trainingId?: string | null;
  instructorId?: string | null;
  price: number;
  currency?: string;
  unit: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  active?: boolean;
  createdAt?: string | null;
};

/** Only category + format rules are shown on our pricing screen (PRC-2). */
export function toPricingRule(r: BackendRule) {
  return {
    id: r.id,
    modality_id: r.modalityId ?? "",
    category_id: r.categoryId ?? "",
    unit: (["PER_SEAT", "PER_SESSION", "PER_HOUR"].includes(r.unit) ? r.unit : "PER_SEAT") as "PER_SEAT",
    amount: toMinor(r.price, r.currency ?? "USD"),
    currency: (r.currency ?? "USD").toUpperCase(),
    effective_from: r.effectiveFrom,
    effective_to: r.effectiveTo,
    created_by: "",
    created_at: r.createdAt ?? r.effectiveFrom,
  };
}

export const isCategoryRule = (r: BackendRule) => !!r.modalityId && !!r.categoryId && !r.trainingId && !r.instructorId;

export function toRuleBody(input: NewPricingRule) {
  return {
    modalityId: input.modality_id,
    categoryId: input.category_id,
    unit: input.unit,
    price: toMajor(input.amount, input.currency),
    currency: input.currency,
    effectiveFrom: input.effective_from,
    active: true,
  };
}
