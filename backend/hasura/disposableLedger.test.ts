// @vitest-environment node
import { mkdirSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { appendLedger, createLedger, readLedger, unresolvedOperations, validateLedgerData } from "./disposableLedger";
import type { ClerkCreation, Header } from "./disposableLedger";
import { journaledMutation } from "./journaledMutation";

const directories: string[] = [];
function pathForTest(): string {
  const dir = mkdtempSync(join(tmpdir(), "harmonise-ledger-"));
  directories.push(dir);
  return join(dir, "ledger.jsonl");
}

afterEach(() => {
  for (const dir of directories.splice(0)) {
    try { unlinkSync(join(dir, "ledger.jsonl")); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    rmdirSync(dir);
  }
});

const runId = "0123456789abcdef0123456789abcdef";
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
const creationStarted: ClerkCreation = {
  kind: "clerk-creation", status: "started", operationId: "b5265e36-d722-4efb-ab5f-c8ad566a9c5d",
  runId, instanceId: "ins_development", role: "band", startedAt: "2025-01-01T00:00:00.000Z",
};
const creationObserved: ClerkCreation = {
  kind: "clerk-creation", status: "observed", operationId: creationStarted.operationId,
  runId, instanceId: "ins_development", role: "band", userId: "user_new",
  createdAt: "2025-01-01T00:00:01.000Z", recordedAt: "2025-01-01T00:00:02.000Z",
  provenance: "unverified-provider-response", cleanupStatus: "blocked", cleanupOutcome: "not-attempted",
};

describe("private fixture ledger", () => {
  it("durably records a creation observation but keeps it unresolved and cleanup blocked", () => {
    const path = pathForTest();
    createLedger(path, header);
    appendLedger(path, creationStarted);
    appendLedger(path, creationObserved);
    const ledger = readLedger(path);
    expect(ledger.entries).toEqual([creationStarted, creationObserved]);
    expect(unresolvedOperations(ledger.entries)).toEqual([creationStarted.operationId]);
    expect(() => appendLedger(path, creationObserved)).toThrow(/transition/);
    expect(() => appendLedger(path, {
      ...creationStarted, operationId: "10ee818b-941a-48f0-aa88-381e4ddf3824",
    })).toThrow();
  });

  it("rejects mismatched run, instance, protected IDs, missing provenance and cleanup approval", () => {
    const path = pathForTest();
    createLedger(path, header);
    expect(() => appendLedger(path, { ...creationStarted, runId: "f".repeat(32) })).toThrow();
    appendLedger(path, creationStarted);
    for (const invalid of [
      { ...creationObserved, runId: "f".repeat(32) },
      { ...creationObserved, instanceId: "ins_other" },
      { ...creationObserved, userId: "user_existing1" },
      { ...creationObserved, provenance: undefined },
      { ...creationObserved, provenance: "verified" },
      { ...creationObserved, cleanupStatus: "eligible" },
      { ...creationObserved, createdAt: "2024-01-01T00:00:00.000Z" },
      { ...creationObserved, token: "secret" },
    ]) {
      expect(() => validateLedgerData(header, [...readLedger(path).entries, invalid])).toThrow();
    }
    expect(readLedger(path).entries).toEqual([creationStarted]);
  });

  it("binds an unverified signup user ID to its registration and requires matching read-back", () => {
    const path = pathForTest();
    createLedger(path, header);
    appendLedger(path, creationStarted);
    const registration: ClerkCreation = {
      kind: "clerk-creation", status: "registration-started", operationId: creationStarted.operationId,
      runId, instanceId: "ins_development", role: "band", clientId: "client_1", signUpId: "signup_1",
      recordedAt: "2025-01-01T00:00:01.000Z",
    };
    const candidate: ClerkCreation = {
      kind: "clerk-creation", status: "registration-user-observed", operationId: creationStarted.operationId,
      runId, instanceId: "ins_development", role: "band", userId: "user_new",
      recordedAt: "2025-01-01T00:00:02.000Z",
    };
    expect(() => appendLedger(path, candidate)).toThrow();
    appendLedger(path, registration);
    for (const invalid of [
      { ...candidate, runId: "f".repeat(32) },
      { ...candidate, instanceId: "ins_other" },
      { ...candidate, userId: "user_existing1" },
      { ...candidate, recordedAt: "2024-01-01T00:00:00.000Z" },
    ]) {
      expect(() => validateLedgerData(header, [...readLedger(path).entries, invalid])).toThrow();
    }
    appendLedger(path, candidate);
    expect(() => appendLedger(path, candidate)).toThrow();
    const observation: ClerkCreation = {
      ...creationObserved, provenance: "unverified-registration-response",
      createdAt: "2025-01-01T00:00:01.000Z", recordedAt: "2025-01-01T00:00:03.000Z",
    };
    expect(() => appendLedger(path, { ...observation, userId: "user_other" })).toThrow();
    appendLedger(path, observation);
    expect(unresolvedOperations(readLedger(path).entries)).toEqual([creationStarted.operationId]);
  });

  it("keeps ambiguous or interrupted registration unresolved and blocks dependent journaled mutations", async () => {
    const path = pathForTest();
    createLedger(path, header);
    appendLedger(path, creationStarted);
    expect(unresolvedOperations(readLedger(path).entries)).toEqual([creationStarted.operationId]);
    appendLedger(path, {
      kind: "clerk-creation", status: "unknown", operationId: creationStarted.operationId,
      runId, instanceId: "ins_development", role: "band", recordedAt: "2025-01-01T00:00:02.000Z",
    });
    expect(() => appendLedger(path, creationObserved)).toThrow(/transition/);
    let called = false;
    await expect(journaledMutation(path, "register", [], async () => { called = true; }, () => []))
      .rejects.toThrow(/reconciliation/);
    expect(called).toBe(false);
  });

  it("retains unresolved intent when recording the creation observation fails", () => {
    const path = pathForTest();
    createLedger(path, header);
    appendLedger(path, creationStarted);
    mkdirSync(`${path}.lock`, { mode: 0o700 });
    try {
      expect(() => appendLedger(path, creationObserved)).toThrow();
    } finally {
      rmdirSync(`${path}.lock`);
    }
    const ledger = readLedger(path);
    expect(ledger.entries).toEqual([creationStarted]);
    expect(unresolvedOperations(ledger.entries)).toEqual([creationStarted.operationId]);
  });

  it("persists identity, dependencies, operations and cleanup evidence", () => {
    const path = pathForTest();
    createLedger(path, header);
    appendLedger(path, { kind: "identity", role: "band", id: "user_new",
      email: `hm+clerk_test_${runId}_band@example.com` });
    const eventId = "cb00d71c-1891-4020-a25c-7f2e43d7c34c";
    const operationId = "b5265e36-d722-4efb-ab5f-c8ad566a9c5d";
    appendLedger(path, { kind: "record", table: "events", id: eventId, parents: ["user_new"] });
    appendLedger(path, { kind: "operation", id: operationId, action: "publish", status: "started", records: [eventId] });
    appendLedger(path, { kind: "operation", id: operationId, action: "publish", status: "unknown", records: [eventId] });
    appendLedger(path, { kind: "cleanup", status: "blocked" });
    const ledger = readLedger(path);
    expect(ledger.header).toEqual(header);
    expect(ledger.entries).toHaveLength(5);
    expect(ledger.entries[3]).toMatchObject({ status: "unknown" });
    expect(() => appendLedger(path, { kind: "operation", id: operationId, action: "publish", status: "succeeded", records: [eventId] })).toThrow();
  });

  it("rejects incomplete baselines, protected identities and unapproved fields", () => {
    const path = pathForTest();
    expect(() => createLedger(path, { ...header, protectedUsers: header.protectedUsers.slice(0, 2) })).toThrow();
    createLedger(path, header);
    expect(() => appendLedger(path, { kind: "identity", role: "band", id: "user_existing1",
      email: `hm+clerk_test_${runId}_band@example.com` })).toThrow();
    expect(() => appendLedger(path, { kind: "record", table: "unexpected", id: "user_new", parents: [] })).toThrow();
    expect(() => appendLedger(path, Object.assign(
      { kind: "cleanup" as const, status: "pending" as const }, { token: "secret" },
    ))).toThrow();
  });

  it("refuses an interrupted ledger instead of treating it as complete", () => {
    const path = pathForTest();
    createLedger(path, header);
    writeFileSync(path, '{"kind":"operation"', { flag: "a" });
    expect(() => readLedger(path)).toThrow(/interrupted/);
  });

  it("rejects a shared database target and repository paths", () => {
    const path = pathForTest();
    expect(() => createLedger(path, {
      ...header, target: { ...header.target, branch: "br-shy-flower-bjkkupp1" },
    })).toThrow();
    expect(() => createLedger(join(process.cwd(), "ledger.jsonl"), header)).toThrow();
  });

  it("records intent before a mutation and persists created records and outcome", async () => {
    const path = pathForTest();
    createLedger(path, header);
    const id = "cb00d71c-1891-4020-a25c-7f2e43d7c34c";
    await journaledMutation(path, "publish", [id], async () => {
      expect(unresolvedOperations(readLedger(path).entries)).toHaveLength(1);
      return id;
    }, (result) => [{ kind: "record", table: "events", id: result, parents: [] }]);
    expect(readLedger(path).entries.map((entry) => entry.kind)).toEqual(["operation", "record", "operation"]);
    expect(unresolvedOperations(readLedger(path).entries)).toEqual([]);
  });

  it("blocks retries after an ambiguous failure until reconciliation is recorded", async () => {
    const path = pathForTest();
    createLedger(path, header);
    await expect(journaledMutation(path, "publish", [], async () => {
      throw new Error("ambiguous request");
    }, () => [])).rejects.toThrow("ambiguous request");
    const pending = unresolvedOperations(readLedger(path).entries);
    expect(pending).toHaveLength(1);
    let called = false;
    await expect(journaledMutation(path, "publish", [], async () => { called = true; }, () => []))
      .rejects.toThrow(/reconciliation/);
    expect(called).toBe(false);
    appendLedger(path, { kind: "reconciliation", operationId: pending[0], outcome: "confirmed_absent" });
    expect(unresolvedOperations(readLedger(path).entries)).toEqual([]);
    await expect(journaledMutation(path, "publish", [], async () => "ok", () => [])).resolves.toBe("ok");
  });

  it("does not start another mutation while an earlier operation is in flight", async () => {
    const path = pathForTest();
    createLedger(path, header);
    let finish: (() => void) | undefined;
    const first = journaledMutation(path, "publish", [], () => new Promise<void>((resolve) => {
      finish = resolve;
    }), () => []);
    expect(finish).toBeDefined();
    let called = false;
    await expect(journaledMutation(path, "publish", [], async () => { called = true; }, () => []))
      .rejects.toThrow(/reconciliation/);
    expect(called).toBe(false);
    finish?.();
    await first;
  });

  it("does not invoke a mutation when a stale journal lock prevents recording intent", async () => {
    const path = pathForTest();
    createLedger(path, header);
    mkdirSync(`${path}.lock`, { mode: 0o700 });
    let called = false;
    try {
      await expect(journaledMutation(path, "publish", [], async () => { called = true; }, () => []))
        .rejects.toThrow();
      expect(called).toBe(false);
    } finally {
      rmdirSync(`${path}.lock`);
    }
  });

  it("journals indirectly created records discovered after a mutation", async () => {
    const path = pathForTest();
    createLedger(path, header);
    const eventId = "cb00d71c-1891-4020-a25c-7f2e43d7c34c";
    const applicationId = "a3b4998d-4c65-47c6-9a9f-d5eecf71d4e4";
    const bookingId = "8180a68a-d8a6-471c-897a-9a760e26867c";
    appendLedger(path, { kind: "record", table: "events", id: eventId, parents: [] });
    appendLedger(path, { kind: "record", table: "gig_applications", id: applicationId, parents: [eventId] });
    await journaledMutation(path, "respond_invitation", [applicationId], async () => "accepted", async () => [
      { kind: "record", table: "confirmed_bookings", id: bookingId, parents: [applicationId, eventId] },
    ]);
    expect(readLedger(path).entries).toContainEqual({
      kind: "record", table: "confirmed_bookings", id: bookingId, parents: [applicationId, eventId],
    });
  });

  it("requires fixture evidence before marking an ambiguous mutation applied", () => {
    const path = pathForTest();
    createLedger(path, header);
    const operationId = "b5265e36-d722-4efb-ab5f-c8ad566a9c5d";
    const eventId = "cb00d71c-1891-4020-a25c-7f2e43d7c34c";
    appendLedger(path, { kind: "operation", id: operationId, action: "publish", status: "started", records: [eventId] });
    appendLedger(path, { kind: "operation", id: operationId, action: "publish", status: "unknown", records: [eventId] });
    expect(() => appendLedger(path, { kind: "reconciliation", operationId, outcome: "confirmed_applied" })).toThrow(/evidence/);
    appendLedger(path, { kind: "record", table: "events", id: eventId, parents: [] });
    appendLedger(path, { kind: "reconciliation", operationId, outcome: "confirmed_applied" });
    expect(unresolvedOperations(readLedger(path).entries)).toEqual([]);
  });

  it("retains an unknown outcome if indirect-record discovery fails", async () => {
    const path = pathForTest();
    createLedger(path, header);
    await expect(journaledMutation(path, "respond_invitation", [], async () => "accepted", async () => {
      throw new Error("record discovery failed");
    })).rejects.toThrow("record discovery failed");
    expect(unresolvedOperations(readLedger(path).entries)).toHaveLength(1);
  });
});
