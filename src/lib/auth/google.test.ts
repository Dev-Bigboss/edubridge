import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function load(mocking: boolean, live = "") {
  vi.stubEnv("NEXT_PUBLIC_API_MOCKING", mocking ? "on" : "off");
  vi.stubEnv("NEXT_PUBLIC_BACKEND_URL", live ? "https://backend.test/api/v1" : "");
  vi.stubEnv("NEXT_PUBLIC_LIVE_MODULES", live);
  vi.resetModules();
  return (await import("./google")).googleSignInUrl;
}

describe("googleSignInUrl", () => {
  it("sends the browser to the live backend's Google route when sign-in is live", async () => {
    expect((await load(false, "auth"))("INSTRUCTOR", "/teach/requests")).toBe("https://backend.test/api/v1/login/google");
  });

  it("never points at another server when neither source is on", async () => {
    expect((await load(false))("LEARNER", null)).toBe("/login?error=GOOGLE_SIGN_IN_FAILED");
  });

  it("goes straight to the app callback when mocking", async () => {
    expect((await load(true))("LEARNER", null)).toBe("/auth/google/callback?role=LEARNER&mock=1");
  });
});
