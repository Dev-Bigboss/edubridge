import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const BASE = "https://backend.test/api/v1";

type Reply = { status: number; body?: unknown };
let replies: Record<string, Reply>;
let calls: { url: string; init: RequestInit }[];

async function load(modules = "auth,catalog,account,enrolments,sessions,files") {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_BACKEND_URL", BASE);
  vi.stubEnv("NEXT_PUBLIC_LIVE_MODULES", modules);
  return import("./routes");
}

beforeEach(() => {
  calls = [];
  replies = {};
  window.localStorage.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: URL | string, init: RequestInit = {}) => {
      const url = String(input);
      calls.push({ url, init });
      const key = `${init.method ?? "GET"} ${new URL(url).pathname.replace("/api/v1", "")}`;
      const r = replies[key] ?? { status: 404, body: { error: { code: 404, message: ["Not found"] } } };
      return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const ok = (data: unknown) => ({ status: 200, body: { status: 200, message: "OK", data, meta: null } });

describe("toUser", () => {
  it("maps BACKOFFICE to admin and instructor approval to our statuses", async () => {
    const { toUser } = await load();
    const me = { id: "u1", email: "a@b.co", name: "A" };
    expect(toUser(me, { roles: ["BACKOFFICE"] }).role).toBe("ADMIN");
    const pending = toUser(me, { roles: ["INSTRUCTOR"], instructorApprovalStatus: "PENDING_APPROVAL" });
    expect(pending).toMatchObject({ role: "INSTRUCTOR", approval_status: "PENDING", onboarding_status: "COMPLETED" });
    const draft = toUser(me, { roles: ["INSTRUCTOR"], instructorApprovalStatus: "DRAFT" });
    expect(draft).toMatchObject({ approval_status: null, onboarding_status: "NOT_STARTED" });
    expect(toUser(me, { roles: ["USER"], learnerOnboardingStatus: "PENDING" })).toMatchObject({
      role: "LEARNER",
      onboarding_status: "NOT_STARTED",
    });
  });
});

describe("matchLive", () => {
  it("only answers for modules that are switched on", async () => {
    const { matchLive } = await load("catalog");
    expect(matchLive("GET", "/catalog/categories")).toBeTypeOf("function");
    expect(matchLive("GET", "/auth/me")).toBeNull();
  });
});

describe("sign-in flow", () => {
  it("logs in, verifies the emailed code, sends the bearer token and keeps the refresh token", async () => {
    const { matchLive } = await load();
    replies["POST /login"] = ok({ requires2FA: true, mfaToken: "mfa-1" });
    replies["POST /login/verify-otp"] = ok({
      accessToken: "acc-1",
      refreshToken: "ref-1",
      roles: ["INSTRUCTOR"],
      onboardingStatus: "APPROVED",
      instructorApprovalStatus: "APPROVED",
    });
    replies["GET /users/me"] = ok({ id: "u1", email: "t@x.co", name: "Tolu", timezone: "Africa/Lagos" });

    const login = await matchLive("POST", "/auth/login")!({ body: { email: "t@x.co", password: "pw" } });
    expect(login).toEqual({ mfa_required: true, mfa_challenge_id: "mfa-1" });

    const verified = (await matchLive("POST", "/auth/mfa/verify")!({
      body: { mfa_challenge_id: "mfa-1", code: "123456" },
    })) as { user: { role: string; approval_status: string } };
    expect(verified.user).toMatchObject({ role: "INSTRUCTOR", approval_status: "APPROVED" });

    const otp = calls.find((c) => c.url.endsWith("/login/verify-otp"))!;
    expect(JSON.parse(String(otp.init.body))).toEqual({ mfaToken: "mfa-1", otp: "123456" });
    const me = calls.find((c) => c.url.endsWith("/users/me"))!;
    expect((me.init.headers as Record<string, string>).Authorization).toBe("Bearer acc-1");
    expect(window.localStorage.getItem("edubridge.live.session.v1")).toContain("ref-1");
  });

  it("refreshes once on a 401, and reports signed out when there is no session", async () => {
    const { matchLive } = await load();
    await expect(matchLive("GET", "/auth/me")!({})).rejects.toMatchObject({ status: 401 });

    window.localStorage.setItem(
      "edubridge.live.session.v1",
      JSON.stringify({ refreshToken: "ref-old", hints: { roles: ["BACKOFFICE"] }, savedAt: Date.now() }),
    );
    replies["POST /refresh"] = { status: 201, body: { status: 201, message: "OK", data: { accessToken: "acc-2", refreshToken: "ref-2" }, meta: null } };
    replies["GET /users/me"] = ok({ id: "a1", email: "admin@x.co", name: "Ada" });
    const res = (await matchLive("GET", "/auth/me")!({})) as { user: { role: string } };
    expect(res.user.role).toBe("ADMIN");
    expect(window.localStorage.getItem("edubridge.live.session.v1")).toContain("ref-2");
  });

  it("turns backend errors into our error shape without exposing server text", async () => {
    const { matchLive } = await load();
    replies["POST /login"] = { status: 404, body: { error: { code: 404, message: ["The truth is out there"] } } };
    await expect(matchLive("POST", "/auth/login")!({ body: {} })).rejects.toMatchObject({
      status: 401,
      code: "INVALID_CREDENTIALS",
      message: "That email and password don't match. Check them and try again.",
    });
    replies["POST /login"] = { status: 400, body: { error: { code: 400, message: ["email must be an email"] } } };
    await expect(matchLive("POST", "/auth/login")!({ body: {} })).rejects.toMatchObject({ code: "VALIDATION_FAILED", message: "email must be an email" });
    replies["POST /login"] = { status: 500, body: { error: { code: 500, message: ["Houston, we have a problem."] } } };
    await expect(matchLive("POST", "/auth/login")!({ body: {} })).rejects.toMatchObject({
      code: "SERVER_ERROR",
      message: "Something went wrong on our side. Please try again.",
    });
  });
});

describe("catalog", () => {
  it("maps categories and modalities to our list shape", async () => {
    const { matchLive } = await load();
    replies["GET /categories"] = ok([{ id: "c1", name: "Professional Exam", description: null, active: true }]);
    replies["GET /modalities"] = ok([{ id: "m1", code: "ONE_ON_ONE", name: "One-on-One", active: true }]);
    expect(await matchLive("GET", "/catalog/categories")!({})).toEqual({
      items: [{ id: "c1", name: "Professional Exam", slug: "professional-exam", description: null, active: true, metadata_fields: [] }],
    });
    expect(await matchLive("GET", "/catalog/modalities")!({})).toMatchObject({
      items: [{ code: "ONE_ON_ONE", pricing_units: ["PER_HOUR", "PER_SESSION"] }],
    });
  });
});

const signIn = () =>
  window.localStorage.setItem(
    "edubridge.live.session.v1",
    JSON.stringify({ refreshToken: "ref", hints: { roles: ["USER"] }, savedAt: Date.now() }),
  );
const tokens = { accessToken: "acc", refreshToken: "ref", roles: ["USER"], onboardingStatus: "PENDING", learnerOnboardingStatus: "PENDING" };
const sent = (suffix: string) => JSON.parse(String(calls.find((c) => c.url.includes(suffix))!.init.body));

describe("codes instead of links", () => {
  it("confirms an email with the 6-digit code and signs in", async () => {
    const { matchLive } = await load();
    replies["POST /users/verify-email"] = ok(tokens);
    replies["GET /users/me"] = ok({ id: "u1", email: "a@x.co", name: "Ada" });
    const res = (await matchLive("POST", "/auth/email/verify")!({ body: { email: "a@x.co", code: "123456" } })) as { user: { id: string } };
    expect(res.user.id).toBe("u1");
    expect(sent("/users/verify-email")).toEqual({ email: "a@x.co", code: "123456" });
    await expect(matchLive("POST", "/auth/email/verify")!({ body: { token: "t" } })).rejects.toMatchObject({ code: "TOKEN_INVALID" });
  });

  it("resets a password with the code and resends sign-in codes", async () => {
    const { matchLive } = await load();
    replies["PUT /reset-password"] = ok(null);
    replies["POST /login/resend-otp"] = ok({ sent: true, message: "ok" });
    await matchLive("POST", "/auth/password/reset")!({ body: { email: "a@x.co", code: "654321", password: "a long new passphrase" } });
    expect(sent("/reset-password")).toEqual({ email: "a@x.co", otp: "654321", password: "a long new passphrase", confirmPassword: "a long new passphrase" });
    await matchLive("POST", "/auth/mfa/resend")!({ body: { mfa_challenge_id: "mfa-9" } });
    expect(sent("/login/resend-otp")).toEqual({ mfaToken: "mfa-9" });
  });

  it("shows a wrong current password under that field", async () => {
    const { matchLive } = await load();
    signIn();
    replies["POST /refresh"] = { status: 201, body: { status: 201, message: "OK", data: { accessToken: "acc", refreshToken: "ref" }, meta: null } };
    replies["GET /users/me"] = ok({ id: "u1", email: "a@x.co", name: "Ada" });
    replies["PUT /users/change-password/u1"] = { status: 400, body: { error: { code: 400, message: ["Invalid password"] } } };
    await expect(matchLive("POST", "/me/password")!({ body: { current_password: "x", new_password: "a long new passphrase" } })).rejects.toMatchObject({
      status: 422,
      fieldErrors: { current_password: ["Your current password is incorrect."] },
    });
  });
});

describe("free enrolment", () => {
  const cohort = (pricing: unknown) => ({
    id: "coh-1",
    trainingId: "3ce33c1c-ddc8-4a69-b81e-b0efd26b4b12",
    name: "Pilot",
    startDate: "2027-01-11",
    endDate: "2027-02-05",
    enrolmentDeadline: "2099-01-01T00:00:00Z",
    capacity: 20,
    status: "OPEN",
    sessions: [],
    pricing,
  });

  it("lets learners join free cohorts and quotes paid ones for checkout", async () => {
    const { matchLive } = await load();
    signIn();
    const { sampleTraining } = await import("./fixtures");
    replies["GET /trainings/3ce33c1c-ddc8-4a69-b81e-b0efd26b4b12"] = ok(sampleTraining);
    replies["GET /enrolments/me"] = ok([]);
    replies["POST /refresh"] = { status: 201, body: { status: 201, message: "OK", data: { accessToken: "acc", refreshToken: "ref" }, meta: null } };

    replies["GET /cohorts/coh-1"] = ok(cohort({ basePrice: 5000, finalPrice: 5000, currency: "USD", unit: "PER_SEAT", isFree: false }));
    const paid = (await matchLive("GET", "/checkout/cohorts/coh-1")!({})) as { free: boolean; blocked: string | null; breakdown: { total: number } | null };
    expect(paid).toMatchObject({ free: false, blocked: null });
    expect(paid.breakdown?.total).toBeGreaterThan(0);
    await expect(matchLive("POST", "/me/enrolments")!({ body: { cohort_id: "coh-1" } })).rejects.toMatchObject({ code: "NOT_FREE" });

    replies["GET /cohorts/coh-1"] = ok(cohort({ basePrice: 5000, finalPrice: 0, currency: "USD", unit: "PER_SEAT", isFree: true, source: "PILOT_PROMOTION" }));
    const free = (await matchLive("GET", "/checkout/cohorts/coh-1")!({})) as { free: boolean; blocked: string | null };
    expect(free).toMatchObject({ free: true, blocked: null });
    replies["POST /cohorts/coh-1/enrol"] = { status: 201, body: { status: 201, message: "OK", data: { id: "en1" }, meta: null } };
    await matchLive("POST", "/me/enrolments")!({ body: { cohort_id: "coh-1" } });
    expect(calls.some((c) => c.url.endsWith("/cohorts/coh-1/enrol") && c.init.method === "POST")).toBe(true);
  });
});

describe("attendance", () => {
  it("sends LATE as present with a note and reads it back", async () => {
    const { matchLive } = await load();
    signIn();
    replies["POST /refresh"] = { status: 201, body: { status: 201, message: "OK", data: { accessToken: "acc", refreshToken: "ref" }, meta: null } };
    replies["GET /users/me"] = ok({ id: "ins1", email: "i@x.co", name: "Ife" });
    replies["GET /cohorts"] = ok([
      {
        id: "coh-1",
        trainingId: "t1",
        name: "Evening",
        startDate: "2027-01-11",
        endDate: "2027-02-05",
        enrolmentDeadline: "2027-01-08T00:00:00Z",
        capacity: 10,
        status: "IN_PROGRESS",
        training: { title: "ACCA FR" },
        sessions: [{ id: "s1", startUtc: "2027-01-11T17:00:00Z", endUtc: "2027-01-11T18:00:00Z", joinUrl: null, status: "SCHEDULED" }],
      },
    ]);
    replies["POST /sessions/s1/attendance"] = ok(null);
    replies["GET /sessions/s1/attendance"] = ok([
      { learnerId: "l1", learner: { name: "Bola" }, status: "PRESENT", notes: "LATE" },
      { learnerId: "l2", learner: { name: "Chidi" }, status: "EXCUSED" },
    ]);
    const res = (await matchLive("PUT", "/sessions/s1/attendance")!({
      body: { marks: [{ learner_id: "l1", status: "LATE" }, { learner_id: "l2", status: "ABSENT" }] },
    })) as { roster: { name: string; status: string }[]; session: { training_title: string } };
    expect(sent("/sessions/s1/attendance")).toEqual({
      attendances: [
        { learnerId: "l1", status: "PRESENT", notes: "LATE" },
        { learnerId: "l2", status: "ABSENT", notes: null },
      ],
    });
    expect(res.roster).toEqual([
      { learner_id: "l1", name: "Bola", status: "LATE" },
      { learner_id: "l2", name: "Chidi", status: "ABSENT" },
    ]);
    expect(res.session.training_title).toBe("ACCA FR");
  });
});

describe("Google tokens in the callback URL", () => {
  it("keeps tokens from the fragment with roles from the token", async () => {
    vi.resetModules();
    const { adoptTokensFromUrl, getHints, getAccessToken } = await import("./tokens");
    const payload = btoa(JSON.stringify({ sub: "u1", roles: ["INSTRUCTOR"] })).replace(/=+$/, "");
    expect(adoptTokensFromUrl("https://app.test/auth/google/callback")).toBe(false);
    expect(adoptTokensFromUrl(`https://app.test/auth/google/callback#accessToken=h.${payload}.s&refreshToken=r1`)).toBe(true);
    expect(getAccessToken()).toBe(`h.${payload}.s`);
    expect(getHints()?.roles).toEqual(["INSTRUCTOR"]);
  });
});
