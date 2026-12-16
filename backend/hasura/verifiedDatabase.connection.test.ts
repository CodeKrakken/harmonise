// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { DatabaseTarget } from "./disposableTarget";
import { connectVerifiedDatabase, IDENTITY_SQL } from "./verifiedDatabase";
import type { IdentityConnection, IdentityRow } from "./verifiedDatabase";

vi.mock("./isolatedTestGuard", () => ({
  refuseUnpreparedLiveTests: vi.fn(),
}));

const expected: DatabaseTarget = {
  project: "test-project",
  branch: "br-disposable",
  database: "neondb",
  role: "harmonise_test_runtime",
};
const identity: IdentityRow = {
  project: expected.project,
  branch: expected.branch,
  database: expected.database,
  role: expected.role,
  session_role: expected.role,
};

function connection(
  rows: IdentityRow[] = [identity],
  options: { connectError?: Error; endError?: Error } = {},
): IdentityConnection & {
  connect: ReturnType<typeof vi.fn>;
  query: ReturnType<typeof vi.fn>;
  end: ReturnType<typeof vi.fn>;
} {
  return {
    connect: vi.fn(async () => {
      if (options.connectError) throw options.connectError;
    }),
    query: vi.fn(async (sql: string) => {
      expect(sql).toBe(IDENTITY_SQL);
      return { rows };
    }),
    end: vi.fn(async () => {
      if (options.endError) throw options.endError;
    }),
  };
}

describe("verified database connection lifecycle", () => {
  it("closes a connection after independently verified identity is still rejected", async () => {
    const client = connection();
    const factory = vi.fn(() => client);
    await expect(connectVerifiedDatabase(factory, expected))
      .rejects.toThrow("Neon connection identity is not independently verified.");
    expect(factory).toHaveBeenCalledOnce();
    expect(client.connect).toHaveBeenCalledOnce();
    expect(client.query).toHaveBeenCalledOnce();
    expect(client.end).toHaveBeenCalledOnce();
  });

  it("rejects owner roles before constructing a database client", async () => {
    const factory = vi.fn(() => connection());
    await expect(connectVerifiedDatabase(factory, { ...expected, role: "neondb_owner" }))
      .rejects.toThrow("The runtime database connection must not use an owner role.");
    expect(factory).not.toHaveBeenCalled();
  });

  it("closes and rejects when the server omits its identity row", async () => {
    const client = connection([]);
    await expect(connectVerifiedDatabase(() => client, expected))
      .rejects.toThrow("Database identity was not returned.");
    expect(client.end).toHaveBeenCalledOnce();
  });

  it("closes and rejects mismatched server identity", async () => {
    const client = connection([{ ...identity, branch: "br-other" }]);
    await expect(connectVerifiedDatabase(() => client, expected)).rejects.toThrow();
    expect(client.end).toHaveBeenCalledOnce();
  });

  it("preserves connection errors and combines them with close failures", async () => {
    const client = connection([identity], {
      connectError: new Error("connect failed"),
      endError: new Error("close failed"),
    });
    const failure = await connectVerifiedDatabase(() => client, expected).catch((error: unknown) => error);
    expect(failure).toMatchObject({ name: "AggregateError" });
    expect(failure).toHaveProperty("errors", expect.arrayContaining([expect.any(Error)]));
    expect(client.end).toHaveBeenCalledOnce();
  });
});
