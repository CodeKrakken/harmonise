// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClientConfig } from "pg";
import type { AccountType } from "../../shared.types";
import {
  finishMarketplaceRun,
  prepareMarketplaceRun,
} from "./marketplaceRunLifecycle";
import type { EnrollmentConnection } from "./operatorSessionEnrollment";
import { createMarketplaceTokenProvider } from "./marketplaceSessions";
import {
  enrollOperatorSession,
  verifyNeonTarget,
  verifyOperatorRole,
} from "./operatorSessionEnrollment";
import { verifyMarketplaceEnrollment } from "./marketplaceEnrollmentReadback";

const fs = vi.hoisted(() => ({
  readFileSync: vi.fn(),
  statSync: vi.fn(),
  writeFileSync: vi.fn(),
  renameSync: vi.fn(),
  unlinkSync: vi.fn(),
}));
const pgClientFactory = vi.hoisted(() => vi.fn<(config: ClientConfig) => EnrollmentConnection>());

vi.mock("node:fs", async (importOriginal) => ({
  ...await importOriginal<typeof import("node:fs")>(),
  ...fs,
}));
vi.mock("pg", () => ({
  default: {
    Client: class {
      private client: EnrollmentConnection;

      constructor(config: ClientConfig) {
        this.client = pgClientFactory(config);
      }

      connect() { return this.client.connect(); }
      query(sql: string, values?: string[]) { return this.client.query(sql, values); }
      end() { return this.client.end(); }
    },
  },
}));
vi.mock("./operatorSessionEnrollment", () => ({
  databaseUrl: (value: string) => new URL(value),
  enrollOperatorSession: vi.fn(),
  verifyNeonTarget: vi.fn(),
  verifyOperatorRole: vi.fn(),
}));
vi.mock("./marketplaceEnrollmentReadback", () => ({
  verifyMarketplaceEnrollment: vi.fn(),
}));
vi.mock("./marketplaceSessions", () => ({
  createMarketplaceTokenProvider: vi.fn(),
}));

const accounts: Record<AccountType, string> = {
  band: "user_3NCFaE9CfjuK2zfTFxlk1DM4yWd",
  promoter: "user_3NCHELukSMVhUMljqjxzWVcOUck",
  venue: "user_3NCHYu2ESwFuPGbXeAV9OX45xGl",
};
const roles: AccountType[] = ["band", "promoter", "venue"];
const sessions: Record<AccountType, string> = {
  band: "sess_band",
  promoter: "sess_promoter",
  venue: "sess_venue",
};
const emails: Record<AccountType, string> = {
  band: "band@example.test",
  promoter: "promoter@example.test",
  venue: "venue@example.test",
};
const metadataFunctions = [
  "test_apply_to_slot", "test_cancel_event", "test_complete_event", "test_decline_applications",
  "test_edit_event", "test_invite_application", "test_publish_event", "test_request_venue",
  "test_respond_to_invitation", "test_respond_to_venue_request", "test_save_venue_availability",
  "test_create_ticket_type", "test_reserve_tickets", "test_submit_review", "test_submit_venue_review",
];
const snapshot = {
  events: [{ id: "event-1", nested: { date: "2025-01-01" } }],
  profiles: [],
};
const runtimePrivileges = {
  rolsuper: false, rolcreaterole: false, rolcreatedb: false, rolbypassrls: false,
  operator_member: false, owner_member: false, private_table_read: false,
  create_run: false, enrol: false, complete_run: false, cleanup_run: false,
  reconcile_run: false,
};
const env: NodeJS.ProcessEnv = {
  NEON_API_KEY: "test-neon-key",
  HARMONISE_ENROLL_DATABASE_URL: "postgres://operator:secret@ep-test.example.test/neondb?sslmode=verify-full",
  HARMONISE_TEST_DATABASE_URL: "postgres://runtime:secret@ep-runtime.example.test/neondb",
  HARMONISE_ENROLL_CONFIRMATION: "YES_OPERATOR_ONLY",
  HARMONISE_TEST_BAND_SESSION_ID: sessions.band,
  HARMONISE_TEST_PROMOTER_SESSION_ID: sessions.promoter,
  HARMONISE_TEST_VENUE_SESSION_ID: sessions.venue,
  CLERK_SECRET_KEY: "sk_test_fake",
  VITE_HASURA_GRAPHQL_ENDPOINT: "https://harmonise-test.hasura.app/v1/graphql",
  HASURA_GRAPHQL_ADMIN_SECRET: "test-admin-secret",
};

type ConnectionOptions = {
  snapshot?: unknown;
  changedSnapshot?: unknown;
  runtimeTarget?: Record<string, unknown>;
  runtimeTargetRows?: unknown[];
  operatorTarget?: Record<string, unknown>;
  runtimePrivileges?: Record<string, unknown>;
  runtimePrivilegeRows?: unknown[];
  snapshotRows?: unknown[];
  reconcileRows?: unknown[];
  throwQuery?: (role: string, sql: string, index: number) => Error | undefined;
  throwConnect?: (role: string) => Error | undefined;
  throwEnd?: (role: string) => Error | undefined;
};

type LifecycleClient = EnrollmentConnection & {
  queries: string[];
  role: string;
};

function connectedRow(role: string) {
  return {
    project: "snowy-frog-04228173",
    branch: "br-shy-flower-bjkkupp1",
    database: "neondb",
    role,
    session_role: role,
  };
}

function sourceMetadata() {
  return {
    version: 3,
    sources: [{
      name: "default",
      kind: "postgres",
      configuration: { connection_info: { database_url: { from_env: "HARMONISE_TEST_DATABASE_URL" } } },
      functions: metadataFunctions.map((name, index) => ({
        function: index === 0 ? { name } : name,
        configuration: { exposed_as: "mutation", session_argument: "hasura_session" },
      })),
    }],
  };
}

function setup(options: ConnectionOptions = {}) {
  const clients: LifecycleClient[] = [];
  const factory = vi.fn((config: ClientConfig): LifecycleClient => {
    const role = config.connectionString?.includes("operator")
      ? "operator_login"
      : "harmonise_test_runtime";
    const client: LifecycleClient = {
      role,
      queries: [],
      connect: vi.fn(async () => {
        const error = options.throwConnect?.(role);
        if (error) throw error;
      }),
      query: vi.fn(async (sql: string): Promise<{ rows: unknown[] }> => {
        const index = client.queries.push(sql) - 1;
        const error = options.throwQuery?.(role, sql, index);
        if (error) throw error;
        if (sql.includes("current_setting('neon.project_id'")) {
          const target = role === "harmonise_test_runtime"
            ? options.runtimeTarget
            : options.operatorTarget;
          const rows = role === "harmonise_test_runtime" ? options.runtimeTargetRows : undefined;
          return {
            rows: rows ?? [connectedRow(role)].map((row) => ({ ...row, ...target })),
          };
        }
        if (sql.includes("pg_role.rolsuper")) {
          return {
            rows: options.runtimePrivilegeRows ??
              [{ ...runtimePrivileges, ...options.runtimePrivileges }],
          };
        }
        if (sql.includes("public.user_accounts")) {
          const useChanged = role === "harmonise_test_runtime" &&
            clients.filter((item) => item.role === role).length > 1;
          const rows = options.snapshotRows ?? [useChanged
            ? options.changedSnapshot ?? options.snapshot ?? snapshot
            : options.snapshot ?? snapshot];
          return { rows };
        }
        if (sql.includes("reconcile_run")) return { rows: options.reconcileRows ?? [] };
        return { rows: [] };
      }),
      end: vi.fn(async () => {
        const error = options.throwEnd?.(role);
        if (error) throw error;
      }),
    };
    clients.push(client);
    return client;
  });
  const fetcher = vi.fn<typeof fetch>(async (input) => {
    if (String(input).endsWith("/v1/metadata")) return Response.json(sourceMetadata());
    if (String(input) === "https://api.clerk.com/v1/instance") {
      return Response.json({ environment_type: "development", id: "ins_test" });
    }
    throw new Error("Unexpected request");
  });
  const tokenProvider = {
    identities: Object.fromEntries(roles.map((role) => [role, {
      userId: accounts[role],
      sessionId: sessions[role],
      expiresAt: Date.now() + 60_000,
    }])) as Record<AccountType, { userId: string; sessionId: string; expiresAt: number }>,
    getAccessToken: vi.fn(async () => "signed-test-token"),
  };
  vi.mocked(createMarketplaceTokenProvider).mockResolvedValue(tokenProvider);
  const dependencies = { fetcher, createConnection: factory };
  return { clients, factory, fetcher, dependencies, tokenProvider };
}

describe("marketplace run lifecycle", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("HARMONISE_ENROLL_RUN_ID", "original-test-value");
    fs.readFileSync.mockReturnValue("PRIVATE_TEST_SETTING=existing\n");
    fs.statSync.mockReturnValue({ mode: 0o100600 });
    fs.writeFileSync.mockImplementation(() => undefined);
    fs.renameSync.mockImplementation(() => undefined);
    fs.unlinkSync.mockImplementation(() => undefined);
    vi.mocked(enrollOperatorSession).mockResolvedValue(undefined);
    vi.mocked(verifyNeonTarget).mockResolvedValue(undefined);
    vi.mocked(verifyOperatorRole).mockResolvedValue(undefined);
    vi.mocked(verifyMarketplaceEnrollment).mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("prepares a run after verifying sources, isolated roles, sessions and unchanged baseline", async () => {
    const { clients, factory, fetcher, dependencies, tokenProvider } = setup();
    const result = await prepareMarketplaceRun({ ...env }, emails, dependencies);
    expect(result.runId).toMatch(/^[0-9a-f-]{36}$/);
    expect(result.baseline).toEqual(snapshot);
    expect(await result.tokenProvider.getAccessToken("band")).toBe("signed-test-token");
    expect(factory).toHaveBeenCalledTimes(3);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(verifyNeonTarget).toHaveBeenCalledOnce();
    expect(verifyOperatorRole).toHaveBeenCalledOnce();
    expect(enrollOperatorSession).toHaveBeenCalledTimes(3);
    expect(verifyMarketplaceEnrollment).not.toHaveBeenCalled();
    const verifyEnrollment = vi.mocked(createMarketplaceTokenProvider).mock.calls[0][1];
    await verifyEnrollment(tokenProvider.identities);
    expect(verifyMarketplaceEnrollment).toHaveBeenCalledWith(
      env,
      result.runId.replaceAll("-", ""),
      tokenProvider.identities,
      dependencies,
    );
    for (const client of clients) expect(client.end).toHaveBeenCalledOnce();
    expect(fs.writeFileSync).toHaveBeenCalledOnce();
    expect(fs.renameSync).toHaveBeenCalledOnce();
  });

  it("uses the pg client factory when no connection factory is injected", async () => {
    const current = setup();
    pgClientFactory.mockImplementation(current.factory);
    await prepareMarketplaceRun(
      { ...env },
      emails,
      { fetcher: current.fetcher },
    );
    expect(pgClientFactory).toHaveBeenCalledTimes(3);
  });

  it("uses the global fetch fallback for Hasura, Clerk and cleanup verification", async () => {
    const current = setup();
    vi.stubGlobal("fetch", current.fetcher);
    try {
      const dependencies = { createConnection: current.factory };
      const prepared = await prepareMarketplaceRun({ ...env }, emails, dependencies);
      await finishMarketplaceRun({ ...env }, prepared.runId, prepared.baseline, dependencies);
      expect(current.fetcher).toHaveBeenCalledTimes(2);
      expect(verifyNeonTarget).toHaveBeenCalledTimes(2);
      expect(vi.mocked(verifyNeonTarget).mock.calls.every((call) => call[2] === current.fetcher)).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("completes and cleans a run, then verifies that pre-existing data is unchanged", async () => {
    const { clients } = setup();
    await finishMarketplaceRun({ ...env }, "11111111-1111-4111-8111-111111111111", snapshot, {
      fetcher: vi.fn<typeof fetch>(),
      createConnection: (config) => {
        const role = config.connectionString?.includes("operator")
          ? "operator_login"
          : "harmonise_test_runtime";
        const client: LifecycleClient = {
          role,
          queries: [],
          connect: vi.fn(async () => undefined),
          query: vi.fn(async (sql: string) => {
            client.queries.push(sql);
            if (sql.includes("current_setting('neon.project_id'")) return { rows: [connectedRow(role)] };
            if (sql.includes("public.user_accounts")) return { rows: [snapshot] };
            if (sql.includes("pg_role.rolsuper")) return { rows: [runtimePrivileges] };
            return { rows: [] };
          }),
          end: vi.fn(async () => undefined),
        };
        clients.push(client);
        return client;
      },
    });
    expect(clients.flatMap((client) => client.queries)
      .some((sql) => sql.startsWith("SELECT harmonise_test.cleanup_run"))).toBe(true);
  });

  it("fails closed when cleanup configuration or a required connection URL is missing", async () => {
    const current = setup();
    await expect(finishMarketplaceRun(
      { ...env, HARMONISE_ENROLL_DATABASE_URL: "" },
      "11111111-1111-4111-8111-111111111111",
      snapshot,
      current.dependencies,
    )).rejects.toThrow("Marketplace cleanup configuration is incomplete.");
    await expect(finishMarketplaceRun(
      { ...env, HARMONISE_TEST_DATABASE_URL: "" },
      "11111111-1111-4111-8111-111111111111",
      snapshot,
      current.dependencies,
    )).rejects.toThrow("Missing HARMONISE_TEST_DATABASE_URL.");
  });

  it("fails if run-scoped cleanup changes the pre-existing snapshot", async () => {
    const changed = { events: [{ id: "different-event" }], profiles: [] };
    const { fetcher } = setup();
    const factory = vi.fn((config: ClientConfig): LifecycleClient => {
      const role = config.connectionString?.includes("operator")
        ? "operator_login"
        : "harmonise_test_runtime";
      const client: LifecycleClient = {
        role,
        queries: [],
        connect: vi.fn(async () => undefined),
        query: vi.fn(async (sql: string) => {
          client.queries.push(sql);
          if (sql.includes("current_setting('neon.project_id'")) return { rows: [connectedRow(role)] };
          if (sql.includes("pg_role.rolsuper")) return { rows: [runtimePrivileges] };
          if (sql.includes("public.user_accounts")) return { rows: [changed] };
          return { rows: [] };
        }),
        end: vi.fn(async () => undefined),
      };
      return client;
    });
    await expect(finishMarketplaceRun(
      { ...env },
      "11111111-1111-4111-8111-111111111111",
      snapshot,
      { fetcher, createConnection: factory },
    )).rejects.toThrow("Run-scoped cleanup changed pre-existing test data.");
  });

  it("rejects incomplete run configuration and non-distinct sessions before network access", async () => {
    const first = setup();
    await expect(prepareMarketplaceRun({ ...env, CLERK_SECRET_KEY: "" }, emails, first.dependencies))
      .rejects.toThrow("Verified operator and runtime test configuration is required.");
    await expect(prepareMarketplaceRun({
      ...env,
      HARMONISE_TEST_VENUE_SESSION_ID: sessions.band,
    }, emails, first.dependencies)).rejects.toThrow("Three distinct fresh Clerk sessions are required.");
    await expect(prepareMarketplaceRun({
      ...env,
      HARMONISE_TEST_BAND_SESSION_ID: "invalid",
    }, emails, first.dependencies)).rejects.toThrow("Three distinct fresh Clerk sessions are required.");
    await expect(prepareMarketplaceRun({
      ...env,
      HARMONISE_TEST_BAND_SESSION_ID: undefined,
    }, emails, first.dependencies)).rejects.toThrow("Three distinct fresh Clerk sessions are required.");
    expect(first.fetcher).not.toHaveBeenCalled();
  });

  it.each([
    ["HTTP source failure", async () => {
      const current = setup();
      current.fetcher.mockResolvedValueOnce(new Response("", { status: 503 }));
      await expect(prepareMarketplaceRun({ ...env }, emails, current.dependencies))
        .rejects.toThrow("Hasura metadata could not be verified.");
    }],
    ["wrong project host", async () => {
      const current = setup();
      await expect(prepareMarketplaceRun({
        ...env,
        VITE_HASURA_GRAPHQL_ENDPOINT: "https://harmonise.hasura.app/v1/graphql",
      }, emails, current.dependencies)).rejects.toThrow("The deployed test Hasura endpoint is not verified.");
    }],
  ])("rejects %s without creating a run", async (_label, exercise) => {
    await exercise();
  });

  it("rejects malformed or incomplete deployed Hasura metadata", async () => {
    const invalidPayload = setup();
    invalidPayload.fetcher.mockResolvedValueOnce(Response.json(null));
    await expect(prepareMarketplaceRun({ ...env }, emails, invalidPayload.dependencies))
      .rejects.toThrow("Marketplace run evidence is incomplete.");

    const badMetadata = setup();
    badMetadata.fetcher.mockResolvedValueOnce(Response.json({ version: 2, sources: [] }));
    await expect(prepareMarketplaceRun({ ...env }, emails, badMetadata.dependencies))
      .rejects.toThrow("The existing Hasura test source is missing or ambiguous.");

    const unsafeFunction = setup();
    unsafeFunction.fetcher.mockResolvedValueOnce(Response.json({
      ...sourceMetadata(),
      sources: [{
        ...sourceMetadata().sources[0],
        functions: sourceMetadata().sources[0].functions.slice(1),
      }],
    }));
    await expect(prepareMarketplaceRun({ ...env }, emails, unsafeFunction.dependencies))
      .rejects.toThrow("Reviewed test-only Hasura functions are incomplete.");

    const wrongBinding = setup();
    wrongBinding.fetcher.mockResolvedValueOnce(Response.json({
      ...sourceMetadata(),
      sources: [{
        ...sourceMetadata().sources[0],
        functions: sourceMetadata().sources[0].functions.map((entry, index) =>
          index === 0 ? { ...entry, configuration: { ...entry.configuration, session_argument: "user_id" } } : entry),
      }],
    }));
    await expect(prepareMarketplaceRun({ ...env }, emails, wrongBinding.dependencies))
      .rejects.toThrow("A test mutation is not bound to the trusted Hasura session.");

    const duplicateFunction = setup();
    const functions = sourceMetadata().sources[0].functions;
    duplicateFunction.fetcher.mockResolvedValueOnce(Response.json({
      ...sourceMetadata(),
      sources: [{
        ...sourceMetadata().sources[0],
        functions: [...functions, functions[0]],
      }],
    }));
    await expect(prepareMarketplaceRun({ ...env }, emails, duplicateFunction.dependencies))
      .rejects.toThrow("Reviewed test-only Hasura functions are incomplete.");

    for (const source of [
      { ...sourceMetadata().sources[0], name: "other" },
      { ...sourceMetadata().sources[0], kind: "mysql" },
      { ...sourceMetadata().sources[0], configuration: {
        connection_info: { database_url: { from_env: "WRONG_DATABASE_URL" } },
      } },
      { ...sourceMetadata().sources[0], functions: "invalid" },
    ]) {
      const current = setup();
      current.fetcher.mockResolvedValueOnce(Response.json({ version: 3, sources: [source] }));
      await expect(prepareMarketplaceRun({ ...env }, emails, current.dependencies))
        .rejects.toThrow("The existing Hasura test source does not match the approved runtime target.");
    }
  });

  it("rejects unsafe runtime privilege and mismatched Neon identity evidence", async () => {
    const privileges = setup({ runtimePrivileges: { cleanup_run: true } });
    await expect(prepareMarketplaceRun({ ...env }, emails, privileges.dependencies))
      .rejects.toThrow("The runtime role has elevated operator or owner privileges.");

    const missingPrivilege = setup({ runtimePrivilegeRows: [] });
    await expect(prepareMarketplaceRun({ ...env }, emails, missingPrivilege.dependencies))
      .rejects.toThrow("Runtime privilege evidence is missing.");

    const missingIdentity = setup({ runtimeTargetRows: [] });
    await expect(prepareMarketplaceRun({ ...env }, emails, missingIdentity.dependencies))
      .rejects.toThrow("Connected Neon identity is missing.");

    const target = setup({ runtimeTarget: { branch: "br-other" } });
    await expect(prepareMarketplaceRun({ ...env }, emails, target.dependencies))
      .rejects.toThrow("Connected Neon identity does not match the approved test target.");
  });

  it("rejects missing snapshots and changed post-enrollment application data", async () => {
    const noSnapshot = setup({ snapshotRows: [] });
    await expect(prepareMarketplaceRun({ ...env }, emails, noSnapshot.dependencies))
      .rejects.toThrow("Marketplace baseline snapshot is incomplete.");

    const changed = setup({ changedSnapshot: { events: [{ id: "foreign-event" }] } });
    await expect(prepareMarketplaceRun({ ...env }, emails, changed.dependencies))
      .rejects.toThrow("Session enrollment changed application data.");
    expect(changed.clients.at(-1)?.end).toHaveBeenCalledOnce();
  });

  it("rejects an unavailable or non-development Clerk instance and cleans up created runs", async () => {
    const unavailable = setup();
    unavailable.fetcher.mockResolvedValueOnce(Response.json(sourceMetadata()));
    unavailable.fetcher.mockResolvedValueOnce(new Response("", { status: 401 }));
    await expect(prepareMarketplaceRun({ ...env }, emails, unavailable.dependencies))
      .rejects.toThrow("Clerk Development instance could not be verified.");
    expect(unavailable.clients.some((client) =>
      client.queries.some((sql) => sql.startsWith("SELECT harmonise_test.cleanup_run")))).toBe(true);

    const wrongInstance = setup();
    wrongInstance.fetcher.mockResolvedValueOnce(Response.json(sourceMetadata()));
    wrongInstance.fetcher.mockResolvedValueOnce(Response.json({ environment_type: "production", id: "ins_test" }));
    await expect(prepareMarketplaceRun({ ...env }, emails, wrongInstance.dependencies))
      .rejects.toThrow("Clerk Development instance identity does not match.");
  });

  it("cleans a created run when enrollment fails and combines cleanup failures", async () => {
    const enrollmentFailure = setup();
    vi.mocked(enrollOperatorSession).mockRejectedValueOnce(new Error("enrollment failed"));
    await expect(prepareMarketplaceRun({ ...env }, emails, enrollmentFailure.dependencies))
      .rejects.toThrow("enrollment failed");
    expect(enrollmentFailure.clients.some((client) =>
      client.queries.some((sql) => sql.startsWith("SELECT harmonise_test.cleanup_run")))).toBe(true);

    const cleanupFailure = setup();
    vi.mocked(enrollOperatorSession).mockRejectedValueOnce(new Error("enrollment failed"));
    vi.mocked(verifyOperatorRole).mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("blocked cleanup"));
    await expect(prepareMarketplaceRun({ ...env }, emails, cleanupFailure.dependencies))
      .rejects.toThrow(AggregateError);
  });

  it("does not clean up when operator setup fails before the run is created", async () => {
    const current = setup();
    vi.mocked(verifyOperatorRole).mockRejectedValueOnce(new Error("operator role rejected"));
    await expect(prepareMarketplaceRun({ ...env }, emails, current.dependencies))
      .rejects.toThrow("operator role rejected");
    expect(current.clients.some((client) =>
      client.queries.some((sql) => sql.startsWith("SELECT harmonise_test.cleanup_run")))).toBe(false);
  });

  it("combines a post-creation reconciliation failure with failed cleanup", async () => {
    let firstReconciliation = true;
    const current = setup({
      throwQuery: (_role, sql) => {
        if (sql.startsWith("SELECT * FROM harmonise_test.reconcile_run") && firstReconciliation) {
          firstReconciliation = false;
          return new Error("reconciliation failed");
        }
        return undefined;
      },
    });
    vi.mocked(verifyNeonTarget)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("cleanup verification failed"));
    await expect(prepareMarketplaceRun({ ...env }, emails, current.dependencies))
      .rejects.toThrow(AggregateError);
  });

  it("blocks cleanup when reconciliation reports uncertain provenance", async () => {
    const current = setup({ reconcileRows: [{ issue: "unmarked record" }] });
    await expect(prepareMarketplaceRun({ ...env }, emails, current.dependencies))
      .rejects.toThrow(AggregateError);
    expect(current.clients.some((client) =>
      client.queries.some((sql) => sql.startsWith("SELECT harmonise_test.cleanup_run")))).toBe(false);
  });

  it("refuses run persistence when private file permissions are too broad", async () => {
    fs.statSync.mockReturnValueOnce({ mode: 0o100644 });
    const current = setup();
    await expect(prepareMarketplaceRun({ ...env }, emails, current.dependencies))
      .rejects.toThrow("The private test environment file permissions are too broad.");
    expect(enrollOperatorSession).not.toHaveBeenCalled();
  });

  it("replaces an existing run ID in the private environment file", async () => {
    fs.readFileSync.mockReturnValueOnce("PRIVATE_TEST_SETTING=existing\nHARMONISE_ENROLL_RUN_ID=old\n");
    const current = setup();
    const result = await prepareMarketplaceRun({ ...env }, emails, current.dependencies);
    expect(fs.writeFileSync).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining(`HARMONISE_ENROLL_RUN_ID=${result.runId.replaceAll("-", "")}`),
      expect.objectContaining({ mode: 0o600, flag: "wx" }),
    );
  });

  it("adds a line break before appending the run ID when needed", async () => {
    fs.readFileSync.mockReturnValueOnce("PRIVATE_TEST_SETTING=existing");
    const current = setup();
    const result = await prepareMarketplaceRun({ ...env }, emails, current.dependencies);
    expect(fs.writeFileSync).toHaveBeenCalledWith(
      expect.any(String),
      `PRIVATE_TEST_SETTING=existing\nHARMONISE_ENROLL_RUN_ID=${result.runId.replaceAll("-", "")}\n`,
      expect.objectContaining({ mode: 0o600, flag: "wx" }),
    );
  });
});
