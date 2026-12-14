// @vitest-environment node
import { mkdirSync, mkdtempSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  appendLedger, assertClerkCleanupEligible, createJournaledClerkUser, createLedger, readLedger, unresolvedOperations,
} from "./disposableLedger";
import type { Header } from "./disposableLedger";

vi.mock("./isolatedTestGuard", () => ({ refuseUnpreparedLiveTests: () => undefined }));
const faults = vi.hoisted(() => ({ failOnWrite: 0, writes: 0, written: false }));
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return {
    ...fs,
    writeSync: (fd: number, buffer: Uint8Array) => {
      const count = fs.writeSync(fd, buffer);
      if (faults.failOnWrite && ++faults.writes === faults.failOnWrite) faults.written = true;
      return count;
    },
    fsyncSync: (fd: number) => {
      if (faults.written) throw new Error("simulated fsync failure");
      fs.fsyncSync(fd);
    },
  };
});

const runId = "0123456789abcdef0123456789abcdef";
const instanceId = "ins_development";
const secret = "test-secret";
const password = "test-password";
const directories: string[] = [];
const header: Header = {
  kind: "run", runId, approvalId: "b5a1552e-c082-407a-b109-b8415c194971",
  target: {
    project: "separate-project", branch: "br-disposable", database: "neondb",
    hasuraHost: "disposable.example.test", metadataDatabase: "hasura_metadata",
  },
  baselineCapturedAt: "2025-01-01T00:00:00Z", baselineComplete: true,
  protectedUsers: [
    { id: "user_existing1", email: "one@example.test" },
    { id: "user_existing2", email: "two@example.test" },
    { id: "user_existing3", email: "three@example.test" },
  ],
};

function ledger(): string {
  const dir = mkdtempSync(join(tmpdir(), "harmonise-clerk-"));
  directories.push(dir);
  const path = join(dir, "ledger.jsonl");
  createLedger(path, header);
  return path;
}

function mockClerk(
  path: string,
  override?: (url: string, method: string, init: RequestInit | undefined, user: Record<string, unknown> | undefined) => Response | undefined,
) {
  let user: Record<string, unknown> | undefined;
  const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const method = init?.method ?? "GET";
    expect(url).toMatch(/^https:\/\/api\.clerk\.com\/v1\//);
    expect(init?.redirect).toBe("error");
    const custom = override?.(url, method, init, user);
    if (custom) return custom;
    if (url.endsWith("/instance")) {
      return Response.json({ object: "instance", id: instanceId, environment_type: "development" });
    }
    if (url.endsWith("/users") && method === "POST") {
      expect(readLedger(path).entries.at(-1)).toMatchObject({ status: "started", runId, instanceId });
      const body = JSON.parse(String(init?.body)) as {
        email_address: string[]; external_id: string; password: string;
      };
      expect(body.password).toBe(password);
      user = {
        object: "user", id: "user_new", external_id: body.external_id, created_at: Date.now(),
        primary_email_address_id: "id_primary",
        email_addresses: [{ object: "email_address", id: "id_primary", email_address: body.email_address[0] }],
      };
      return Response.json(user);
    }
    if (url.endsWith("/users/user_new") && method === "GET" && user) return Response.json(user);
    throw new Error("Unexpected request");
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

afterEach(() => {
  faults.failOnWrite = 0;
  faults.writes = 0;
  faults.written = false;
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

describe("journaled Clerk creation (mocked transport only)", () => {
  it("persists verified creation before returning and checks exact cleanup provenance", async () => {
    const path = ledger();
    const fetcher = mockClerk(path);
    await expect(createJournaledClerkUser(path, runId, instanceId, "band", secret, password)).resolves.toBe("user_new");
    const entries = readLedger(path).entries;
    expect(entries.map((entry) => entry.kind === "clerk-creation" ? entry.status : entry.kind))
      .toEqual(["started", "observed", "identity", "verified"]);
    expect(entries[3]).toMatchObject({ runId, instanceId, userId: "user_new", provenance: "provider-create-and-readback" });
    expect(JSON.stringify(entries)).not.toContain(secret);
    expect(JSON.stringify(entries)).not.toContain(password);
    expect(unresolvedOperations(entries)).toEqual([]);
    await expect(assertClerkCleanupEligible(path, runId, instanceId, "user_new", secret)).resolves.toBeUndefined();
    for (const [run, instance, id] of [
      ["f".repeat(32), instanceId, "user_new"],
      [runId, "ins_other", "user_new"],
      [runId, instanceId, "user_existing1"],
    ]) await expect(assertClerkCleanupEligible(path, run, instance, id, secret)).rejects.toThrow();
    await expect(createJournaledClerkUser(path, runId, instanceId, "band", secret, password)).rejects.toThrow();
    expect(fetcher.mock.calls.every(([, init]) => init?.method !== "DELETE")).toBe(true);
  });

  it("does not accept caller-supplied verified entries", () => {
    const path = ledger();
    expect(() => appendLedger(path, {
      kind: "clerk-creation", status: "verified", operationId: "b5265e36-d722-4efb-ab5f-c8ad566a9c5d",
      runId, instanceId, role: "band", userId: "user_new", recordedAt: "2025-01-01T00:00:01.000Z",
      provenance: "provider-create-and-readback", cleanupStatus: "pending", cleanupOutcome: "not-attempted",
    })).toThrow(/cannot be supplied/);
  });

  it("rejects missing credentials and a different run without contacting Clerk", async () => {
    const path = ledger();
    const fetcher = mockClerk(path);
    await expect(createJournaledClerkUser(path, runId, instanceId, "band", "", password)).rejects.toThrow();
    await expect(createJournaledClerkUser(path, "f".repeat(32), instanceId, "band", secret, password)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    ["wrong instance", Response.json({ object: "instance", id: "ins_other", environment_type: "development" })],
    ["production", Response.json({ object: "instance", id: instanceId, environment_type: "production" })],
    ["insufficient permissions", new Response(null, { status: 403 })],
  ])("rejects %s before recording or creating", async (_label, response) => {
    const path = ledger();
    const fetcher = mockClerk(path, (url) => url.endsWith("/instance") ? response : undefined);
    await expect(createJournaledClerkUser(path, runId, instanceId, "band", secret, password)).rejects.toThrow();
    expect(readLedger(path).entries).toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["incomplete response", Response.json({ object: "user" })],
    ["provider error", new Response(null, { status: 503 })],
  ])("leaves %s unresolved and ineligible", async (_label, response) => {
    const path = ledger();
    mockClerk(path, (url, method) => url.endsWith("/users") && method === "POST" ? response : undefined);
    await expect(createJournaledClerkUser(path, runId, instanceId, "band", secret, password)).rejects.toThrow();
    expect(readLedger(path).entries.map((entry) => entry.kind === "clerk-creation" ? entry.status : entry.kind))
      .toEqual(["started", "unknown"]);
    await expect(assertClerkCleanupEligible(path, runId, instanceId, "user_new", secret)).rejects.toThrow();
    await expect(createJournaledClerkUser(path, runId, instanceId, "band", secret, password)).rejects.toThrow();
  });

  it("leaves read-back failures unresolved", async () => {
    const path = ledger();
    mockClerk(path, (url, _method, _init, user) =>
      url.endsWith("/users/user_new") && user ? Response.json({ ...user, id: "user_other" }) : undefined);
    await expect(createJournaledClerkUser(path, runId, instanceId, "band", secret, password))
      .rejects.toThrow(/does not match/);
    expect(readLedger(path).entries.map((entry) => entry.kind === "clerk-creation" ? entry.status : entry.kind))
      .toEqual(["started", "observed"]);
    await expect(assertClerkCleanupEligible(path, runId, instanceId, "user_new", secret)).rejects.toThrow();
  });

  it("leaves creation unresolved if the authenticated instance changes after the response", async () => {
    const path = ledger();
    let instances = 0;
    mockClerk(path, (url) => url.endsWith("/instance") && ++instances === 2
      ? Response.json({ object: "instance", id: "ins_other", environment_type: "development" })
      : undefined);
    await expect(createJournaledClerkUser(path, runId, instanceId, "band", secret, password)).rejects.toThrow();
    expect(unresolvedOperations(readLedger(path).entries)).toHaveLength(1);
    await expect(assertClerkCleanupEligible(path, runId, instanceId, "user_new", secret)).rejects.toThrow();
  });

  it("leaves creation unresolved when exact-ID read access is denied", async () => {
    const path = ledger();
    mockClerk(path, (url) => url.endsWith("/users/user_new") ? new Response(null, { status: 403 }) : undefined);
    await expect(createJournaledClerkUser(path, runId, instanceId, "band", secret, password)).rejects.toThrow(/403/);
    expect(unresolvedOperations(readLedger(path).entries)).toHaveLength(1);
  });

  it("does not accept a protected provider ID as a created fixture", async () => {
    const path = ledger();
    mockClerk(path, (url, method, init) => {
      if (!url.endsWith("/users") || method !== "POST") return undefined;
      const body = JSON.parse(String(init?.body)) as { email_address: string[]; external_id: string };
      return Response.json({
        object: "user", id: "user_existing1", external_id: body.external_id, created_at: Date.now(),
        primary_email_address_id: "id_primary",
        email_addresses: [{ object: "email_address", id: "id_primary", email_address: body.email_address[0] }],
      });
    });
    await expect(createJournaledClerkUser(path, runId, instanceId, "band", secret, password)).rejects.toThrow();
    expect(unresolvedOperations(readLedger(path).entries)).toHaveLength(1);
    await expect(assertClerkCleanupEligible(path, runId, instanceId, "user_existing1", secret)).rejects.toThrow();
  });

  it("keeps an in-flight or interrupted creation ineligible", async () => {
    const path = ledger();
    let rejectPost: ((error: Error) => void) | undefined;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith("/instance")) {
        return Response.json({ object: "instance", id: instanceId, environment_type: "development" });
      }
      if (String(input).endsWith("/users") && init?.method === "POST") {
        return new Promise<Response>((_resolve, reject) => { rejectPost = reject; });
      }
      throw new Error("Unexpected request");
    }));
    const attempt = createJournaledClerkUser(path, runId, instanceId, "band", secret, password);
    await vi.waitFor(() => expect(rejectPost).toBeDefined());
    expect(unresolvedOperations(readLedger(path).entries)).toHaveLength(1);
    await expect(assertClerkCleanupEligible(path, runId, instanceId, "user_new", secret)).rejects.toThrow();
    rejectPost?.(new Error("connection interrupted"));
    await expect(attempt).rejects.toThrow();
    expect(unresolvedOperations(readLedger(path).entries)).toHaveLength(1);
  });

  it("does not issue creation if persisting intent fails", async () => {
    const path = ledger();
    const fetcher = mockClerk(path, (url) => {
      if (url.endsWith("/instance")) mkdirSync(`${path}.lock`, { mode: 0o700 });
      return undefined;
    });
    await expect(createJournaledClerkUser(path, runId, instanceId, "band", secret, password)).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(1);
    rmdirSync(`${path}.lock`);
    expect(readLedger(path).entries).toEqual([]);
  });

  it("keeps intent unresolved if persistence fails after creation", async () => {
    const path = ledger();
    mockClerk(path, (url, method) => {
      if (url.endsWith("/users") && method === "POST") {
        mkdirSync(`${path}.lock`, { mode: 0o700 });
        return Response.json({ object: "user" });
      }
      return undefined;
    });
    await expect(createJournaledClerkUser(path, runId, instanceId, "band", secret, password)).rejects.toThrow();
    rmdirSync(`${path}.lock`);
    expect(unresolvedOperations(readLedger(path).entries)).toHaveLength(1);
    await expect(assertClerkCleanupEligible(path, runId, instanceId, "user_new", secret)).rejects.toThrow();
  });

  it("keeps a successful response unresolved if final verification cannot be persisted", async () => {
    const path = ledger();
    let instances = 0;
    mockClerk(path, (url) => {
      if (url.endsWith("/instance") && ++instances === 3) mkdirSync(`${path}.lock`, { mode: 0o700 });
      return undefined;
    });
    await expect(createJournaledClerkUser(path, runId, instanceId, "band", secret, password)).rejects.toThrow();
    rmdirSync(`${path}.lock`);
    expect(readLedger(path).entries.map((entry) => entry.kind === "clerk-creation" ? entry.status : entry.kind))
      .toEqual(["started", "observed"]);
    await expect(assertClerkCleanupEligible(path, runId, instanceId, "user_new", secret)).rejects.toThrow();
  });

  it("retains a blocking lock if a verification write succeeds but fsync fails", async () => {
    const path = ledger();
    let instances = 0;
    mockClerk(path, (url) => {
      if (url.endsWith("/instance") && ++instances === 3) faults.failOnWrite = 2;
      return undefined;
    });
    await expect(createJournaledClerkUser(path, runId, instanceId, "band", secret, password)).rejects.toThrow(/fsync/);
    expect(() => readLedger(path)).toThrow();
    await expect(assertClerkCleanupEligible(path, runId, instanceId, "user_new", secret)).rejects.toThrow();
  });
});
