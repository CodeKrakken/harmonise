// @vitest-environment node
import { mkdirSync, mkdtempSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Locator, Page, Route } from "@playwright/test";
import {
  assertClerkCleanupEligible, createLedger, readLedger, registerJournaledClerkUser, unresolvedOperations,
} from "./disposableLedger";
import type { Header } from "./disposableLedger";

vi.mock("./isolatedTestGuard", () => ({ refuseUnpreparedLiveTests: () => undefined }));

const runId = "0123456789abcdef0123456789abcdef";
const instanceId = "ins_development";
const secret = "test-secret";
const password = "test-password";
const endpoint = "https://disposable.example.test/v1/graphql";
const email = `hm+clerk_test_${runId}_band@example.com`;
const directories: string[] = [];
const header: Header = {
  kind: "run", runId, approvalId: "b5a1552e-c082-407a-b109-b8415c194971",
  target: { project: "separate-project", branch: "br-disposable", database: "neondb",
    hasuraHost: "disposable.example.test", metadataDatabase: "hasura_metadata" },
  baselineCapturedAt: "2025-01-01T00:00:00Z", baselineComplete: true,
  protectedUsers: [
    { id: "user_existing1", email: "one@example.test" },
    { id: "user_existing2", email: "two@example.test" },
    { id: "user_existing3", email: "three@example.test" },
  ],
};

function ledger(): string {
  const dir = mkdtempSync(join(tmpdir(), "harmonise-browser-ledger-"));
  directories.push(dir);
  const path = join(dir, "ledger.jsonl");
  createLedger(path, header);
  return path;
}

type Fault = "missing-signup" | "client-mismatch" | "missing-user" | "wrong-user" |
  "readback" | "interrupted" | "intent-write" | "final-write" | "unverified-email" |
  "already-complete" | "protected-user" | "wrong-instance" | "password-entry" |
  "pending-then-complete" | "signup-rate-limit" | "user-not-visible" | "user-timeout" |
  "candidate-write";

function fixtures(path: string, fault?: Fault) {
  let handler: ((route: Route) => Promise<void>) | undefined;
  let held: Promise<void> | undefined;
  const route: Partial<Route> = {
    fallback: vi.fn(async () => {
      expect(readLedger(path).entries.at(-1)).toMatchObject({
        kind: "clerk-creation", status: "verified", userId: "user_new",
      });
    }),
    abort: vi.fn(),
  };
  let evaluations = 0;
  const joinClick = vi.fn(async () => {
    expect(readLedger(path).entries.at(-1)).toMatchObject({ kind: "clerk-creation", status: "started" });
  });
  const verifyClick = vi.fn(async () => {
    if (fault === "interrupted") throw new Error("registration interrupted");
    if (!handler) throw new Error("Missing request gate");
    held = handler(route as Route);
  });
  const locator: Partial<Locator> = {
    fill: vi.fn(), selectOption: vi.fn(), waitFor: vi.fn(), click: vi.fn(),
  };
  const page: Partial<Page> = {
    route: vi.fn(async (_url, callback) => { handler = callback as (route: Route) => Promise<void>; }),
    unroute: vi.fn(),
    goto: vi.fn(),
    waitForFunction: vi.fn(),
    evaluate: vi.fn(async () => {
      evaluations += 1;
      return {
        clientId: "client_1",
        signUpId: evaluations === 1 || fault === "missing-signup" ? undefined : "signup_1",
      };
    }),
    getByLabel: vi.fn((label) => label === "Password" && fault === "password-entry"
      ? { ...locator, fill: vi.fn().mockRejectedValue(new Error(password)) } as Locator
      : locator as Locator),
    getByRole: vi.fn((_role, options) => ({
      ...locator, click: options?.name === "Join" ? joinClick : verifyClick,
    }) as Locator),
  };

  let clients = 0;
  let signups = 0;
  let users = 0;
  let createdAt = 0;
  const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    expect(init?.method).toBe("GET");
    expect(init?.redirect).toBe("error");
    const url = String(input);
    if (url === "https://api.clerk.com/v1/instance") {
      return Response.json({ object: "instance",
        id: fault === "wrong-instance" ? "ins_other" : instanceId, environment_type: "development" });
    }
    if (url === "https://api.clerk.com/v1/clients/client_1") {
      clients += 1;
      if (fault === "intent-write" && clients === 1) mkdirSync(`${path}.lock`, { mode: 0o700 });
      return Response.json({ object: "client", id: "client_1", session_ids: [],
        sign_up_id: clients === 1 ? null : fault === "client-mismatch" ? "signup_other" : "signup_1" });
    }
    if (url === "https://api.clerk.com/v1/sign_ups/signup_1") {
      signups += 1;
      if (fault === "signup-rate-limit" && signups === 2) return new Response(null, { status: 429 });
      if (fault === "candidate-write" && signups === 2) mkdirSync(`${path}.lock`, { mode: 0o700 });
      const pending = signups === 1 || (fault === "pending-then-complete" && signups === 2);
      return Response.json({
        object: "sign_up_attempt", id: "signup_1", email_address: email, external_id: null,
        status: pending && fault !== "already-complete" ? "missing_requirements" : "complete",
        created_user_id: pending || fault === "missing-user" ? null
          : fault === "protected-user" ? "user_existing1" : "user_new",
        created_session_id: pending ? null : "session_1",
        unverified_fields: pending ? ["email_address"] : [],
      });
    }
    if (url === "https://api.clerk.com/v1/users/user_new" ||
        (fault === "protected-user" && url === "https://api.clerk.com/v1/users/user_existing1")) {
      users += 1;
      if (fault === "user-not-visible" && users === 1) return new Response(null, { status: 404 });
      if (fault === "user-timeout" && users === 1) throw new DOMException("timeout", "TimeoutError");
      if (fault === "readback" && users === 2) return new Response(null, { status: 403 });
      if (fault === "final-write" && users === 2) mkdirSync(`${path}.lock`, { mode: 0o700 });
      if (!createdAt) createdAt = Date.now();
      return Response.json({
        object: "user", id: fault === "wrong-user" ? "user_other"
          : fault === "protected-user" ? "user_existing1" : "user_new",
        external_id: null, created_at: createdAt, primary_email_address_id: "email_1",
        email_addresses: [{ object: "email_address", id: "email_1", email_address: email,
          verification: { object: "verification_otp",
            status: fault === "unverified-email" ? "unverified" : "verified", strategy: "email_code" } }],
      });
    }
    throw new Error("Unexpected request");
  });
  vi.stubGlobal("fetch", fetcher);
  return { page: page as Page, route, fetcher, joinClick, held: () => held };
}

afterEach(() => {
  vi.unstubAllGlobals();
  for (const dir of directories.splice(0)) {
    const path = join(dir, "ledger.jsonl");
    try { rmdirSync(`${path}.lock`); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    unlinkSync(path);
    rmdirSync(dir);
  }
});

describe("browser signup journal (mocked only)", () => {
  it("binds the browser client to an authenticated signup and blocks GraphQL until verified", async () => {
    const path = ledger();
    const { page, route, held, fetcher } = fixtures(path);
    await expect(registerJournaledClerkUser(path, runId, instanceId, "band", secret, password,
      "Test band", page, endpoint)).resolves.toBe("user_new");
    await held();
    expect(route.fallback).toHaveBeenCalledOnce();
    expect(route.abort).not.toHaveBeenCalled();
    const entries = readLedger(path).entries;
    expect(entries.map((entry) => entry.kind === "clerk-creation" ? entry.status : entry.kind))
      .toEqual(["started", "registration-started", "registration-user-observed", "observed", "identity", "verified"]);
    expect(entries.at(-1)).toMatchObject({ userId: "user_new", provenance: "browser-signup-and-readback" });
    expect(unresolvedOperations(entries)).toEqual([]);
    expect(JSON.stringify(entries)).not.toContain(secret);
    expect(JSON.stringify(entries)).not.toContain(password);
    await expect(assertClerkCleanupEligible(path, runId, instanceId, "user_new", secret)).resolves.toBeUndefined();
    expect(fetcher.mock.calls.every(([, init]) => init?.method === "GET")).toBe(true);
  });

  it("waits for pending signup completion without creating a second user", async () => {
    const path = ledger();
    const { page, joinClick, fetcher } = fixtures(path, "pending-then-complete");
    await expect(registerJournaledClerkUser(path, runId, instanceId, "band", secret, password,
      "Test band", page, endpoint)).resolves.toBe("user_new");
    expect(joinClick).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith("/sign_ups/signup_1"))).toHaveLength(3);
  });

  it.each(["user-not-visible", "user-timeout"] as const)(
    "retains an unverified signup ID on %s without retrying or permitting cleanup", async (fault) => {
      const path = ledger();
      const { page, route, held, fetcher, joinClick } = fixtures(path, fault);
      await expect(registerJournaledClerkUser(path, runId, instanceId, "band", secret, password,
        "Test band", page, endpoint)).rejects.toThrow();
      await held();
      expect(route.abort).toHaveBeenCalledOnce();
      expect(readLedger(path).entries.at(-1)).toMatchObject({
        status: "registration-user-observed", userId: "user_new", runId, instanceId,
      });
      expect(unresolvedOperations(readLedger(path).entries)).toHaveLength(1);
      expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith("/users/user_new"))).toHaveLength(1);
      await expect(assertClerkCleanupEligible(path, runId, instanceId, "user_new", secret)).rejects.toThrow();
      await expect(registerJournaledClerkUser(path, runId, instanceId, "band", secret, password,
        "Test band", page, endpoint)).rejects.toThrow();
      expect(joinClick).toHaveBeenCalledOnce();
    },
  );

  it("does not retry a rate-limited completion or guess the user ID", async () => {
    const path = ledger();
    const { page, route, held, fetcher, joinClick } = fixtures(path, "signup-rate-limit");
    await expect(registerJournaledClerkUser(path, runId, instanceId, "band", secret, password,
      "Test band", page, endpoint)).rejects.toThrow("(429)");
    await held();
    expect(route.abort).toHaveBeenCalledOnce();
    expect(readLedger(path).entries.at(-1)).toMatchObject({ status: "registration-started" });
    expect(unresolvedOperations(readLedger(path).entries)).toHaveLength(1);
    expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith("/sign_ups/signup_1"))).toHaveLength(2);
    expect(joinClick).toHaveBeenCalledOnce();
  });

  it("stops before read-back when the signup user ID cannot be persisted", async () => {
    const path = ledger();
    const { page, route, held, fetcher } = fixtures(path, "candidate-write");
    await expect(registerJournaledClerkUser(path, runId, instanceId, "band", secret, password,
      "Test band", page, endpoint)).rejects.toThrow();
    await held();
    expect(route.abort).toHaveBeenCalledOnce();
    rmdirSync(`${path}.lock`);
    expect(readLedger(path).entries.at(-1)).toMatchObject({ status: "registration-started" });
    expect(unresolvedOperations(readLedger(path).entries)).toHaveLength(1);
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith("/users/user_new"))).toBe(false);
    await expect(assertClerkCleanupEligible(path, runId, instanceId, "user_new", secret)).rejects.toThrow();
  });

  it.each(["missing-signup", "client-mismatch", "missing-user", "wrong-user", "readback", "interrupted",
    "unverified-email", "already-complete", "protected-user"] as const)(
    "keeps %s unresolved and ineligible", async (fault) => {
      const path = ledger();
      const { page, route, held } = fixtures(path, fault);
      await expect(registerJournaledClerkUser(path, runId, instanceId, "band", secret, password,
        "Test band", page, endpoint)).rejects.toThrow();
      await held();
      if (held()) expect(route.abort).toHaveBeenCalledOnce();
      expect(unresolvedOperations(readLedger(path).entries)).toHaveLength(1);
      await expect(assertClerkCleanupEligible(path, runId, instanceId, "user_new", secret)).rejects.toThrow();
    },
  );

  it("refuses a different Clerk instance before signup", async () => {
    const path = ledger();
    const { page, joinClick } = fixtures(path, "wrong-instance");
    await expect(registerJournaledClerkUser(path, runId, instanceId, "band", secret, password,
      "Test band", page, endpoint)).rejects.toThrow();
    expect(joinClick).not.toHaveBeenCalled();
    expect(readLedger(path).entries).toEqual([]);
  });

  it("does not expose a failed password entry", async () => {
    const path = ledger();
    const { page, joinClick } = fixtures(path, "password-entry");
    await expect(registerJournaledClerkUser(path, runId, instanceId, "band", secret, password,
      "Test band", page, endpoint)).rejects.toThrow("Browser registration password entry failed.");
    expect(joinClick).not.toHaveBeenCalled();
    expect(readLedger(path).entries).toEqual([]);
  });

  it("never clicks signup if the attempt cannot be persisted", async () => {
    const path = ledger();
    const { page, joinClick } = fixtures(path, "intent-write");
    await expect(registerJournaledClerkUser(path, runId, instanceId, "band", secret, password,
      "Test band", page, endpoint)).rejects.toThrow();
    expect(joinClick).not.toHaveBeenCalled();
  });

  it("leaves the creation unresolved if final persistence fails", async () => {
    const path = ledger();
    const { page, route, held } = fixtures(path, "final-write");
    await expect(registerJournaledClerkUser(path, runId, instanceId, "band", secret, password,
      "Test band", page, endpoint)).rejects.toThrow();
    await held();
    expect(route.abort).toHaveBeenCalledOnce();
    rmdirSync(`${path}.lock`);
    expect(unresolvedOperations(readLedger(path).entries)).toHaveLength(1);
    await expect(assertClerkCleanupEligible(path, runId, instanceId, "user_new", secret)).rejects.toThrow();
  });
});
