import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function load(env: Record<string, string>) {
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  vi.resetModules();
  return import("./client");
}

describe("only documented endpoints reach a server", () => {
  it("never sends an undocumented call when demo data is off", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const { api, isAvailable } = await load({
      NEXT_PUBLIC_API_MOCKING: "off",
      NEXT_PUBLIC_BACKEND_URL: "https://backend.test/api/v1",
      NEXT_PUBLIC_LIVE_MODULES: "catalog",
    });
    await expect(api("/me/recommendations")).rejects.toMatchObject({ status: 501, code: "NOT_AVAILABLE" });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(isAvailable("GET", "/me/recommendations")).toBe(false);
    expect(isAvailable("GET", "/catalog/categories")).toBe(true);
  });

  it("refuses everything without a live list or demo data, still without a request", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const { api } = await load({ NEXT_PUBLIC_API_MOCKING: "off", NEXT_PUBLIC_BACKEND_URL: "", NEXT_PUBLIC_LIVE_MODULES: "" });
    await expect(api("/catalog/categories")).rejects.toMatchObject({ code: "NOT_AVAILABLE" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("addresses demo data to this app, not another server", async () => {
    const { DEMO_API_URL } = await load({ NEXT_PUBLIC_API_MOCKING: "on" });
    expect(new URL(DEMO_API_URL).origin).toBe(window.location.origin);
    expect(DEMO_API_URL.endsWith("/demo-api")).toBe(true);
  });
});
