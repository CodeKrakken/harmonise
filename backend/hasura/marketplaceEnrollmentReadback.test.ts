// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { EXISTING_TEST_IDENTITY } from "./disposableLedger";
import { verifyMarketplaceEnrollment } from "./marketplaceEnrollmentReadback";
import { IDENTITY_SQL } from "./verifiedDatabase";

const now = Date.now();
const runId = "12345678123412341234123456789abc";
const uuid = "12345678-1234-1234-1234-123456789abc";
const env = {
  HARMONISE_ENROLL_CONFIRMATION: "YES_OPERATOR_ONLY",
  HARMONISE_ENROLL_DATABASE_URL: "postgres://operator:secret@ep-target.example.test/neondb?sslmode=verify-full",
  NEON_API_KEY: "fake-api-key",
};
const roles = ["band", "promoter", "venue"] as const;
const identities = Object.fromEntries(roles.map((role) => [role, {
  userId: EXISTING_TEST_IDENTITY.accounts[role], sessionId: `sess_${role}`, expiresAt: now + 60_000,
}])) as Record<typeof roles[number], { userId: string; sessionId: string; expiresAt: number }>;
const projectPath = "/api/v2/projects/snowy-frog-04228173";
const branchPath = `${projectPath}/branches/br-shy-flower-bjkkupp1`;
const operator = {
  current_role: "operator_login", session_role: "operator_login",
  rolsuper: false, rolcreaterole: false, rolcreatedb: false, rolbypassrls: false,
  operator_member: true, owner_member: false, elevated_member: false, unexpected_member: false,
  private_table_privileges: false, private_sequence_privileges: false, private_function_privileges: false,
};
const connected = {
  ...EXISTING_TEST_IDENTITY.neon, role: "operator_login", session_role: "operator_login",
};

function setup(options: {
  role?: unknown[]; identity?: unknown[]; binding?: unknown[]; neon?: Record<string, unknown>;
  connectFails?: boolean; endFails?: boolean; clock?: () => number;
} = {}) {
  const neon: Record<string, unknown> = {
    [projectPath]: { project: { id: EXISTING_TEST_IDENTITY.neon.project } },
    [branchPath]: { branch: { id: EXISTING_TEST_IDENTITY.neon.branch, project_id: EXISTING_TEST_IDENTITY.neon.project } },
    [`${branchPath}/databases`]: { databases: [{ id: 1, name: "neondb", branch_id: EXISTING_TEST_IDENTITY.neon.branch }] },
    [`${branchPath}/endpoints`]: { endpoints: [{
      id: "ep-target", host: "ep-target.example.test", type: "read_write", disabled: false,
      project_id: EXISTING_TEST_IDENTITY.neon.project, branch_id: EXISTING_TEST_IDENTITY.neon.branch,
    }] },
    ...options.neon,
  };
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    expect(init?.method).toBe("GET");
    expect(init?.redirect).toBe("error");
    const url = new URL(String(input));
    expect(url.origin).toBe("https://console.neon.tech");
    return Response.json(neon[url.pathname] ?? {});
  });
  const client = {
    connect: vi.fn(async () => { if (options.connectFails) throw new Error("secret"); }),
    end: vi.fn(async () => { if (options.endFails) throw new Error("secret"); }),
    query: vi.fn(async (sql: string, values?: string[]): Promise<{ rows: unknown[] }> => {
      if (sql === IDENTITY_SQL) return { rows: options.identity ?? [connected] };
      if (sql.includes("pg_catalog.pg_roles")) return { rows: options.role ?? [operator] };
      if (sql.includes("harmonise_test.enrollment_status")) {
        const role = roles.find((item) => identities[item].sessionId === values?.[1]);
        return { rows: options.binding ?? [{
          user_id: role ? identities[role].userId : "",
          enrolled_at: new Date(now - 1000), expires_at: new Date(now + 120_000),
        }] };
      }
      throw new Error("Unexpected query");
    }),
  };
  const createConnection = vi.fn(() => client);
  return { client, fetcher, createConnection, dependencies: {
    fetcher, createConnection, now: options.clock ?? (() => now),
  } };
}

describe("marketplace operator enrollment readback", () => {
  it("verifies the control plane, restricted role, connected identity and three exact run bindings", async () => {
    const { client, fetcher, createConnection, dependencies } = setup();
    await verifyMarketplaceEnrollment(env, runId, identities, dependencies);
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(createConnection.mock.invocationCallOrder[0]).toBeGreaterThan(fetcher.mock.invocationCallOrder[3]);
    expect(createConnection).toHaveBeenCalledWith(expect.objectContaining({
      ssl: { rejectUnauthorized: true }, connectionTimeoutMillis: 10_000,
      connectionString: "postgres://operator:secret@ep-target.example.test:5432/neondb",
    }));
    expect(client.query).toHaveBeenCalledTimes(5);
    expect(client.query.mock.calls[0][0]).toBe(IDENTITY_SQL);
    expect(client.query.mock.calls[1][0]).toContain("pg_catalog.pg_roles");
    for (const [index, role] of roles.entries()) {
      expect(client.query.mock.calls[index + 2][0]).toMatch(/^\s*SELECT user_id, enrolled_at, expires_at\s+FROM harmonise_test\.enrollment_status\(\$1::uuid, \$2::text\)$/);
      expect(client.query.mock.calls[index + 2][1]).toEqual([uuid, identities[role].sessionId]);
    }
    expect(client.end).toHaveBeenCalledOnce();
  });

  it.each([
    { HARMONISE_ENROLL_CONFIRMATION: "" },
    { HARMONISE_ENROLL_DATABASE_URL: "postgres://operator@ep-target.example.test/other" },
    { HARMONISE_ENROLL_DATABASE_URL: "postgres://operator@ep-target.example.test/neondb?sslmode=disable" },
    { NEON_API_KEY: "" },
  ])("rejects unsafe configuration before any network call", async (changes) => {
    const { fetcher, createConnection, dependencies } = setup();
    await expect(verifyMarketplaceEnrollment({ ...env, ...changes }, runId, identities, dependencies)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
    expect(createConnection).not.toHaveBeenCalled();
  });

  it("rejects invalid runs, accounts, duplicated sessions and expired tokens before network access", async () => {
    for (const [run, current] of [
      [uuid, identities],
      [runId, { ...identities, band: { ...identities.band, userId: "user_foreign" } }],
      [runId, { ...identities, band: { ...identities.band, sessionId: identities.venue.sessionId } }],
      [runId, { ...identities, band: { ...identities.band, expiresAt: now } }],
    ] as const) {
      const { fetcher, dependencies } = setup();
      await expect(verifyMarketplaceEnrollment(env, run, current, dependencies)).rejects.toThrow();
      expect(fetcher).not.toHaveBeenCalled();
    }
  });

  it("rejects control-plane target mismatch before connecting", async () => {
    const { createConnection, dependencies } = setup({
      neon: { [branchPath]: { branch: { id: "br-other", project_id: EXISTING_TEST_IDENTITY.neon.project } } },
    });
    await expect(verifyMarketplaceEnrollment(env, runId, identities, dependencies)).rejects.toThrow();
    expect(createConnection).not.toHaveBeenCalled();
  });

  it.each([
    { role: [{ ...operator, rolbypassrls: true }] },
    { role: [{ ...operator, private_function_privileges: true }] },
    { identity: [] },
    { identity: [{ ...connected, project: null }] },
    { identity: [{ ...connected, project: "other" }] },
    { identity: [{ ...connected, branch: "br-other" }] },
    { identity: [{ ...connected, database: "other" }] },
    { identity: [{ ...connected, session_role: "other" }] },
    { connectFails: true },
    { endFails: true },
  ])("fails closed on invalid connected identity or lifecycle %#", async (options) => {
    const { client, dependencies } = setup(options);
    await expect(verifyMarketplaceEnrollment(env, runId, identities, dependencies)).rejects.toThrow(
      "Marketplace enrollment readback could not be verified.",
    );
    expect(client.end).toHaveBeenCalledOnce();
  });

  it.each([
    [],
    [{ user_id: "user_foreign", enrolled_at: new Date(now - 1), expires_at: new Date(now + 1000) }],
    [{ user_id: identities.band.userId, enrolled_at: new Date(now - 1), expires_at: new Date(now) }],
    [{ user_id: identities.band.userId, enrolled_at: new Date(now + 1), expires_at: new Date(now + 1000) }],
    [{ user_id: identities.band.userId, enrolled_at: "invalid", expires_at: new Date(now + 1000) }],
    Array(2).fill({ user_id: identities.band.userId, enrolled_at: new Date(now - 1), expires_at: new Date(now + 1000) }),
  ])("rejects absent, invalid, expired or ambiguous binding %#", async (...binding) => {
    const { client, dependencies } = setup({ binding });
    await expect(verifyMarketplaceEnrollment(env, runId, identities, dependencies)).rejects.toThrow();
    expect(client.end).toHaveBeenCalledOnce();
  });

  it("rechecks expiry after all reads and sanitizes connection errors", async () => {
    let calls = 0;
    const { dependencies } = setup({ clock: () => ++calls >= 5 ? now + 120_001 : now });
    await expect(verifyMarketplaceEnrollment(env, runId, identities, dependencies))
      .rejects.toThrow("Marketplace enrollment readback could not be verified.");
    const failed = setup({ connectFails: true });
    const error = await verifyMarketplaceEnrollment(env, runId, identities, failed.dependencies)
      .catch((caught: unknown) => String(caught));
    expect(error).not.toContain("secret");
  });
});
