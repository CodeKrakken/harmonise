// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isolatedEndpoint, refuseUnpreparedLiveTests } from "./isolatedTestGuard";
import { assertClerkCleanupEligible, createJournaledClerkUser, registerJournaledClerkUser } from "./disposableLedger";
import type { Page } from "@playwright/test";

describe("isolated integration test guard", () => {
  beforeEach(() => {
    vi.stubEnv("HARMONISE_LIVE_CONFIRMATION", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("refuses live startup without explicit isolated-test confirmation", () => {
    expect(() => refuseUnpreparedLiveTests()).toThrow(/disabled/);
  });

  it("allows explicit confirmation only for the pinned test endpoint", () => {
    vi.stubEnv("HARMONISE_LIVE_CONFIRMATION", "YES_ISOLATED_ONLY");
    vi.stubEnv("VITE_HASURA_GRAPHQL_ENDPOINT", "https://harmonise-test.hasura.app/v1/graphql");
    expect(() => refuseUnpreparedLiveTests()).not.toThrow();
    vi.stubEnv("VITE_HASURA_GRAPHQL_ENDPOINT", "https://harmonise.example.test/v1/graphql");
    expect(() => refuseUnpreparedLiveTests()).toThrow(/disabled/);
  });

  it("refuses the unintegrated Clerk creation and cleanup interfaces before any request", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    await expect(createJournaledClerkUser("/unused", "run", "instance", "band", "secret", "password"))
      .rejects.toThrow(/disabled/);
    await expect(assertClerkCleanupEligible("/unused", "run", "instance", "user", "secret"))
      .rejects.toThrow(/disabled/);
    await expect(registerJournaledClerkUser("/unused", "run", "instance", "band", "secret", "password",
      "name", {} as Page, "https://example.test/v1/graphql")).rejects.toThrow(/disabled/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects both live runner configurations before launching services", async () => {
    await expect(import("../../vitest.live.config")).rejects.toThrow(/disabled/);
    await expect(import("../../playwright.live.config")).rejects.toThrow(/disabled/);
  });

  it("rejects individual live suites before they can issue requests", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    await expect(import("./liveBackend.live")).rejects.toThrow(/disabled/);
    await expect(import("./marketplaceCancellation.live")).rejects.toThrow(/disabled/);
    await expect(import("../../frontend/e2e-live/registration.live.spec")).rejects.toThrow(/disabled/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects opt-in integration suites before test setup", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    vi.stubEnv("HARMONISE_ISOLATED_PROFILE_CONFIRMATION", "YES_DISPOSABLE_PROFILES_ONLY");
    vi.stubEnv("HARMONISE_ISOLATED_CONFIRMATION", "YES_ISOLATED_ONLY");
    await expect(import("./accountProfile.integration.test")).rejects.toThrow(/disabled/);
    await expect(import("./isolatedPermissions.integration.test")).rejects.toThrow(/disabled/);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("accepts only explicit opt-in and a loopback GraphQL endpoint", () => {
    expect(isolatedEndpoint("YES_ISOLATED_ONLY", "http://127.0.0.1:8080/v1/graphql"))
      .toBe("http://127.0.0.1:8080/v1/graphql");
    expect(isolatedEndpoint("YES_ISOLATED_ONLY", "http://[::1]:8080/v1/graphql"))
      .toBe("http://[::1]:8080/v1/graphql");
  });

  it("accepts only the pinned remote test project over HTTPS", () => {
    expect(isolatedEndpoint("YES_ISOLATED_ONLY", "https://harmonise-test.hasura.app/v1/graphql"))
      .toBe("https://harmonise-test.hasura.app/v1/graphql");
    for (const endpoint of [
      "http://harmonise-test.hasura.app/v1/graphql",
      "https://dominant-tahr-12.hasura.app/v1/graphql",
      "https://harmonise-test.hasura.app.example.test/v1/graphql",
      "https://other.hasura.app/v1/graphql",
      "https://harmonise-test.hasura.app/v1/graphql?x=1",
      "https://harmonise-test.hasura.app:8443/v1/graphql",
    ]) expect(() => isolatedEndpoint("YES_ISOLATED_ONLY", endpoint)).toThrow();
  });

  it("rejects missing confirmation, remote addresses, embedded credentials and redirects", () => {
    for (const [confirmation, endpoint] of [
      ["", "http://127.0.0.1:8080/v1/graphql"],
      ["YES_ISOLATED_ONLY", "https://example.test/v1/graphql"],
      ["YES_ISOLATED_ONLY", "http://localhost:8080/v1/graphql"],
      ["YES_ISOLATED_ONLY", "http://localhost.example.test/v1/graphql"],
      ["YES_ISOLATED_ONLY", "http://name:password@localhost/v1/graphql"],
      ["YES_ISOLATED_ONLY", "http://localhost/v1/graphql?redirect=remote"],
      ["YES_ISOLATED_ONLY", "http://localhost/other"],
    ]) expect(() => isolatedEndpoint(confirmation, endpoint)).toThrow();
  });
});
