// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { assertConnectedIdentity, connectVerifiedDatabase } from "./verifiedDatabase";
import type { IdentityRow } from "./verifiedDatabase";
import type { DatabaseTarget } from "./disposableTarget";
import { createHasuraSourceProbe } from "./hasuraSourceProbe";
import { verifyDisposableIsolation } from "./disposableVerification";
import type { Approval, VerificationReaders } from "./disposableVerification";
import type { Header } from "./disposableLedger";

const expected: DatabaseTarget = {
  project: "test-project", branch: "br-disposable", database: "neondb", role: "harmonise_test_runtime",
};
const row: IdentityRow = { ...expected, session_role: expected.role };

describe("database connection isolation", () => {
  it("does not contact Hasura while independent instance verification is unavailable", async () => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(createHasuraSourceProbe("https://disposable.example.test", "secret", expected, fetcher)())
      .rejects.toThrow(/disabled/);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("does not construct or connect a client while independent verification is unavailable", async () => {
    const factory = vi.fn(() => ({
      connect: vi.fn(async () => {}),
      query: vi.fn(async (_sql: string) => ({ rows: [row] })),
      end: vi.fn(async () => {}),
    }));
    await expect(connectVerifiedDatabase(factory, expected)).rejects.toThrow(/disabled/);
    expect(factory).not.toHaveBeenCalled();
  });

  it("does not invoke verification readers while live execution is disabled", async () => {
    const read = vi.fn(async (): Promise<never> => { throw new Error("Reader was invoked."); });
    const readers: VerificationReaders = {
      branch: read, database: read, hasura: read, runtime: read,
      clerkInstance: read, clerkUsers: read, clerkFixture: read, inventory: read,
    };
    const header: Header = {
      kind: "run", runId: "0123456789abcdef0123456789abcdef",
      approvalId: "b5a1552e-c082-407a-b109-b8415c194971",
      target: { project: expected.project, branch: expected.branch, database: expected.database,
        hasuraHost: "disposable.example.test", metadataDatabase: "metadata" },
      baselineCapturedAt: "2025-01-01T00:00:00Z", baselineComplete: true,
      protectedUsers: [
        { id: "user_one", email: "one@example.test" },
        { id: "user_two", email: "two@example.test" },
        { id: "user_three", email: "three@example.test" },
      ],
    };
    const approval: Approval = {
      confirmation: "YES_DISPOSABLE_ONLY", runId: header.runId, approvalId: header.approvalId,
      database: expected, origin: { kind: "schema-only-project", reviewedSchemaOnly: true },
      hasuraInstanceId: "disposable", protectedHasuraInstanceId: "protected",
      clerkInstanceId: "development", privileges: [],
    };
    await expect(verifyDisposableIsolation(approval, { header, entries: [] }, readers)).rejects.toThrow(/disabled/);
    expect(read).not.toHaveBeenCalled();
  });

  it("does not acquire unverified clients for either shared or production targets", async () => {
    const factory = vi.fn(() => ({
      connect: vi.fn(async () => {}),
      query: vi.fn(async (_sql: string) => ({ rows: [row] })),
      end: vi.fn(async () => {}),
    }));
    for (const target of [
      { ...expected, branch: "br-shy-flower-bjkkupp1" },
      { ...expected, project: "production-project" },
      { ...expected, role: "neondb_owner" as const },
    ]) await expect(connectVerifiedDatabase(factory, target)).rejects.toThrow(/disabled/);
    expect(factory).not.toHaveBeenCalled();
  });

  it("checks a server identity against the approved target", () => {
    expect(() => assertConnectedIdentity(expected, row)).not.toThrow();
    for (const actual of [
      { ...row, project: null },
      { ...row, branch: "br-shy-flower-bjkkupp1" },
      { ...row, database: "other" },
      { ...row, role: "neondb_owner" },
      { ...row, session_role: "neondb_owner" },
    ]) expect(() => assertConnectedIdentity(expected, actual)).toThrow();
  });
});
