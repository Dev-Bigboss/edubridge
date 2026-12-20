import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const BASE = "https://backend.test/api/v1";

type Reply = { status: number; body?: unknown };
let replies: Record<string, Reply>;
let calls: { url: string; init: RequestInit }[];

async function load(modules = "auth,catalog") {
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
    replies["POST /login"] = { status: 401, body: { error: { code: 401, message: ["Invalid credentials"] } } };
    await expect(matchLive("POST", "/auth/login")!({ body: {} })).rejects.toMatchObject({
      status: 401,
      code: "UNAUTHENTICATED",
      message: "Invalid credentials",
    });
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
