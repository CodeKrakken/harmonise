// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { enrollOperatorSession, runOperatorSessionEnrollmentCli } from "./operatorSessionEnrollment";

const env = {
  HARMONISE_ENROLL_CONFIRMATION: "YES_OPERATOR_ONLY",
  HARMONISE_ENROLL_DATABASE_URL: "postgres://operator:dbsecret@ep-target.example.test/neondb?sslmode=verify-full",
  HARMONISE_ENROLL_RUN_ID: "12345678-1234-1234-1234-123456789abc",
  HARMONISE_ENROLL_SESSION_ID: "sess_123",
  HARMONISE_ENROLL_USER_ID: "user_3NCFaE9CfjuK2zfTFxlk1DM4yWd",
  HARMONISE_ENROLL_EMAIL: "fixture@example.test",
  HARMONISE_ENROLL_CLERK_INSTANCE_ID: "ins_123",
  CLERK_SECRET_KEY: "sk_test_secret",
  NEON_API_KEY: "neon-secret",
};

const projectPath = "/api/v2/projects/snowy-frog-04228173";
const branchPath = `${projectPath}/branches/br-shy-flower-bjkkupp1`;
const endpoint = {
  id: "ep-target", host: "ep-target.example.test", type: "read_write", disabled: false,
  project_id: "snowy-frog-04228173", branch_id: "br-shy-flower-bjkkupp1",
};
const database = { id: 1, name: "neondb", branch_id: "br-shy-flower-bjkkupp1" };
const reconciliation = " Enrollment may have committed; reconcile operator-side before retrying.";
const enrollSql = "SELECT harmonise_test.enrol_session($1::uuid, $2::text, $3::text, $4::timestamptz)";
const operatorRole = {
  current_role: "operator_login", session_role: "operator_login",
  rolsuper: false, rolcreaterole: false, rolcreatedb: false, rolbypassrls: false,
  operator_member: true, owner_member: false, elevated_member: false,
  unexpected_member: false, private_table_privileges: false,
  private_sequence_privileges: false, private_function_privileges: false,
};

function setup(overrides: {
  instance?: unknown; user?: unknown; session?: unknown; neon?: Record<string, unknown>;
  roleRows?: unknown[];
} = {}) {
  const expiry = Date.now() + 120_000;
  const instance = { object: "instance", id: "ins_123", environment_type: "development" };
  const user = {
    object: "user", id: env.HARMONISE_ENROLL_USER_ID, primary_email_address_id: "email_123",
    email_addresses: [{ object: "email_address", id: "email_123", email_address: env.HARMONISE_ENROLL_EMAIL }],
  };
  const session = {
    object: "session", id: "sess_123", user_id: env.HARMONISE_ENROLL_USER_ID, status: "active",
    actor: null, expire_at: expiry + 10_000, abandon_at: expiry,
  };
  const neon: Record<string, unknown> = {
    [projectPath]: { project: { id: "snowy-frog-04228173" } },
    [branchPath]: { branch: { id: "br-shy-flower-bjkkupp1", project_id: "snowy-frog-04228173" } },
    [`${branchPath}/databases`]: { databases: [database] },
    [`${branchPath}/endpoints`]: { endpoints: [endpoint] },
    ...overrides.neon,
  };
  const fetcher = vi.fn<typeof fetch>(async (input) => {
    const url = new URL(String(input));
    if (url.origin === "https://console.neon.tech") return Response.json(neon[url.pathname] ?? {});
    if (url.origin !== "https://api.clerk.com") throw new Error("Unexpected origin");
    if (url.pathname === "/v1/instance") return Response.json(overrides.instance ?? instance);
    if (url.pathname === "/v1/users") return Response.json(overrides.user ?? [user]);
    if (url.pathname === "/v1/sessions/sess_123") return Response.json(overrides.session ?? session);
    throw new Error("Unexpected request");
  });
  const connection = {
    connect: vi.fn(async () => {}),
    query: vi.fn(async (sql: string, _values?: string[]): Promise<{ rows: unknown[] }> =>
      ({ rows: sql === enrollSql ? [{ enrol_session: null }] : overrides.roleRows ?? [operatorRole] })),
    end: vi.fn(async () => {}),
  };
  const createConnection = vi.fn(() => connection);
  return { expiry, fetcher, connection, createConnection };
}

describe("operator session enrollment", () => {
  it("verifies the Development instance, account and active session before the privileged parameterized call", async () => {
    const { expiry, fetcher, connection, createConnection } = setup();
    await enrollOperatorSession(env, { fetcher, createConnection });
    expect(fetcher.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
      "/v1/instance", "/v1/users", "/v1/sessions/sess_123",
      projectPath, branchPath, `${branchPath}/databases`, `${branchPath}/endpoints`,
    ]);
    expect(fetcher.mock.calls.every(([, options]) => options?.method === "GET" && options.redirect === "error")).toBe(true);
    expect(fetcher.mock.calls.slice(3).every(([, options]) =>
      (options?.headers as Record<string, string>).authorization === "Bearer neon-secret")).toBe(true);
    expect(createConnection.mock.invocationCallOrder[0]).toBeGreaterThan(fetcher.mock.invocationCallOrder[6]);
    expect(createConnection).toHaveBeenCalledWith(expect.objectContaining({
      connectionString: "postgres://operator:dbsecret@ep-target.example.test:5432/neondb",
      ssl: { rejectUnauthorized: true },
      connectionTimeoutMillis: 10_000,
      statement_timeout: 30_000,
      query_timeout: 35_000,
    }));
    expect(connection.query).toHaveBeenCalledTimes(2);
    expect(connection.query.mock.calls[0][0]).toContain("pg_catalog.pg_roles");
    expect(connection.query).toHaveBeenCalledWith(
      enrollSql,
      [env.HARMONISE_ENROLL_RUN_ID, "sess_123", env.HARMONISE_ENROLL_USER_ID, new Date(expiry).toISOString()],
    );
    expect(connection.end).toHaveBeenCalledOnce();
  });

  it.each([
    { HARMONISE_ENROLL_CONFIRMATION: "" },
    { HARMONISE_ENROLL_RUN_ID: "not-a-uuid" },
    { HARMONISE_ENROLL_SESSION_ID: "../sessions" },
    { HARMONISE_ENROLL_USER_ID: "user_bad/id" },
    { HARMONISE_ENROLL_USER_ID: "user_foreign" },
    { HARMONISE_ENROLL_EMAIL: "invalid" },
    { HARMONISE_ENROLL_CLERK_INSTANCE_ID: "" },
    { CLERK_SECRET_KEY: "sk_live_secret" },
    { NEON_API_KEY: "" },
    { HARMONISE_ENROLL_DATABASE_URL: "postgres://operator@ep-target.example.test/other" },
    { HARMONISE_ENROLL_DATABASE_URL: "postgres://operator@ep-target.example.test:5433/neondb" },
    { HARMONISE_ENROLL_DATABASE_URL: "postgres://operator@db.example.test/db?sslmode=disable" },
    { HARMONISE_ENROLL_DATABASE_URL: "postgres://operator@db.example.test/db?host=other" },
    { HARMONISE_ENROLL_DATABASE_URL: "postgres://operator@db.example.test/db?sslmode=verify-full&sslmode=verify-full" },
  ])("rejects unsafe configuration before any network call: %j", async (changes) => {
    const { fetcher, createConnection } = setup();
    await expect(enrollOperatorSession({ ...env, ...changes }, { fetcher, createConnection }))
      .rejects.toThrow("Session enrollment failed at configuration.");
    expect(fetcher).not.toHaveBeenCalled();
    expect(createConnection).not.toHaveBeenCalled();
  });

  it.each([
    "user_3NCFaE9CfjuK2zfTFxlk1DM4yWd",
    "user_3NCHELukSMVhUMljqjxzWVcOUck",
    "user_3NCHYu2ESwFuPGbXeAV9OX45xGl",
  ])("accepts approved account %s only after Clerk verification", async (userId) => {
    const expiry = Date.now() + 120_000;
    const { fetcher, createConnection, connection } = setup({
      user: [{ object: "user", id: userId, primary_email_address_id: "e", email_addresses: [
        { object: "email_address", id: "e", email_address: env.HARMONISE_ENROLL_EMAIL },
      ] }],
      session: { object: "session", id: "sess_123", user_id: userId, status: "active",
        actor: null, expire_at: expiry, abandon_at: expiry },
    });
    await enrollOperatorSession({ ...env, HARMONISE_ENROLL_USER_ID: userId }, { fetcher, createConnection });
    expect(connection.query.mock.calls[1][1]?.[2]).toBe(userId);
  });

  it("allows unrelated read-only and disabled endpoints while selecting the single enabled writer", async () => {
    const { fetcher, createConnection, connection } = setup({
      neon: { [`${branchPath}/endpoints`]: { endpoints: [
        endpoint,
        { ...endpoint, id: "ep-reader", host: "ep-reader.example.test", type: "read_only" },
        { ...endpoint, id: "ep-disabled", host: "ep-disabled.example.test", disabled: true },
      ] } },
    });
    await enrollOperatorSession(env, { fetcher, createConnection });
    expect(connection.query).toHaveBeenCalledTimes(2);
  });

  it("allows additional parsed emails when the primary email and approved user match", async () => {
    const { fetcher, createConnection, connection } = setup({
      user: [{ object: "user", id: env.HARMONISE_ENROLL_USER_ID, primary_email_address_id: "e", email_addresses: [
        { object: "email_address", id: "e2", email_address: "other@example.test" },
        { object: "email_address", id: "e", email_address: "FIXTURE@example.test" },
      ] }],
    });
    await enrollOperatorSession(env, { fetcher, createConnection });
    expect(connection.query).toHaveBeenCalledTimes(2);
  });

  it.each([
    { [projectPath]: { project: { id: "foreign" } } },
    { [projectPath]: {} },
    { [branchPath]: { branch: { id: "br-other", project_id: "snowy-frog-04228173" } } },
    { [branchPath]: { branch: { id: "br-shy-flower-bjkkupp1", project_id: "foreign" } } },
    { [`${branchPath}/databases`]: { databases: [] } },
    { [`${branchPath}/databases`]: { databases: [{ ...database, branch_id: "br-other" }] } },
    { [`${branchPath}/databases`]: { databases: [database, { ...database, id: 2 }] } },
    { [`${branchPath}/databases`]: { databases: [database, { ...database, name: "other" }] } },
    { [`${branchPath}/databases`]: { databases: [database], pagination: { cursor: "more" } } },
    { [`${branchPath}/endpoints`]: { endpoints: [] } },
    { [`${branchPath}/endpoints`]: { endpoints: [{ ...endpoint, branch_id: "br-other" }] } },
    { [`${branchPath}/endpoints`]: { endpoints: [{ ...endpoint, project_id: "foreign" }] } },
    { [`${branchPath}/endpoints`]: { endpoints: [{ ...endpoint, disabled: true }] } },
    { [`${branchPath}/endpoints`]: { endpoints: [{ ...endpoint, disabled: undefined }] } },
    { [`${branchPath}/endpoints`]: { endpoints: [{ ...endpoint, type: "read_only" }] } },
    { [`${branchPath}/endpoints`]: { endpoints: [{ ...endpoint, host: undefined }] } },
    { [`${branchPath}/endpoints`]: { endpoints: [{ ...endpoint, host: "ep-target-pooler.example.test" }] } },
    { [`${branchPath}/endpoints`]: { endpoints: [{ ...endpoint, hosts: { read_write_host: "other" } }] } },
    { [`${branchPath}/endpoints`]: { endpoints: [endpoint, endpoint] } },
    { [`${branchPath}/endpoints`]: { endpoints: [
      endpoint, { ...endpoint, id: "ep-second", host: "ep-second.example.test" },
    ] } },
    { [`${branchPath}/endpoints`]: { endpoints: [endpoint], pagination: { cursor: "more" } } },
  ])("rejects foreign, incomplete or ambiguous Neon evidence %#", async (neon) => {
    const { fetcher, createConnection } = setup({ neon });
    await expect(enrollOperatorSession(env, { fetcher, createConnection })).rejects.toThrow(/^Session enrollment failed at Neon verification\.$/);
    expect(createConnection).not.toHaveBeenCalled();
  });

  it.each([
    "postgres://operator:secret@ep-foreign.example.test/neondb",
    "postgres://operator:secret@ep-target-pooler.example.test/neondb",
  ])("rejects foreign and pooled operator hostname %s", async (url) => {
    const { fetcher, createConnection } = setup();
    await expect(enrollOperatorSession({ ...env, HARMONISE_ENROLL_DATABASE_URL: url }, { fetcher, createConnection }))
      .rejects.toThrow(/^Session enrollment failed at Neon verification\.$/);
    expect(createConnection).not.toHaveBeenCalled();
  });

  it("fails closed on a denied or invalid Neon response without leaking the API key", async () => {
    for (const response of [new Response(null, { status: 403 }), new Response("invalid")]) {
      const { fetcher: valid, createConnection } = setup();
      const fetcher = vi.fn<typeof fetch>(async (input, init) =>
        String(input).includes("console.neon.tech") ? response : valid(input, init));
      await expect(enrollOperatorSession(env, { fetcher, createConnection })).rejects.toThrow(/^Session enrollment failed at Neon verification\.$/);
      expect(createConnection).not.toHaveBeenCalled();
    }
  });

  it.each([
    { instance: { object: "instance", id: "ins_other", environment_type: "development" } },
    { instance: { object: "instance", id: "ins_123", environment_type: "production" } },
    { user: [] },
    { user: [{ object: "user", id: "user_other", primary_email_address_id: "e", email_addresses: [
      { object: "email_address", id: "e", email_address: env.HARMONISE_ENROLL_EMAIL },
    ] }] },
    { user: [{ object: "user", id: env.HARMONISE_ENROLL_USER_ID, primary_email_address_id: "e2", email_addresses: [
      { object: "email_address", id: "e", email_address: env.HARMONISE_ENROLL_EMAIL },
      { object: "email_address", id: "e2", email_address: "other@example.test" },
    ] }] },
    { user: [{ object: "user", id: env.HARMONISE_ENROLL_USER_ID, primary_email_address_id: "e", email_addresses: [
      { object: "email_address", id: "e", email_address: env.HARMONISE_ENROLL_EMAIL },
      { object: "email_address", id: "e2", email_address: "invalid" },
    ] }] },
    { session: { object: "session", id: "sess_123", user_id: env.HARMONISE_ENROLL_USER_ID, status: "revoked" } },
    { session: { object: "session", id: "sess_123", user_id: env.HARMONISE_ENROLL_USER_ID, status: "active", actor: null,
      expire_at: 1, abandon_at: 1 } },
    { session: { object: "session", id: "sess_123", user_id: "user_other", status: "active", actor: null,
      expire_at: Date.now() + 120_000, abandon_at: Date.now() + 120_000 } },
    { session: { object: "session", id: "sess_123", user_id: env.HARMONISE_ENROLL_USER_ID, status: "active", actor: {},
      expire_at: Date.now() + 120_000, abandon_at: Date.now() + 120_000 } },
  ])("fails closed on unverified Clerk evidence %#", async (overrides) => {
    const { fetcher, createConnection } = setup(overrides);
    await expect(enrollOperatorSession(env, { fetcher, createConnection })).rejects.toThrow();
    expect(createConnection).not.toHaveBeenCalled();
  });

  it("does not connect on Clerk transport failures and never exposes their details", async () => {
    const { createConnection } = setup();
    const fetcher = vi.fn<typeof fetch>(async () => { throw new Error("sk_test_secret"); });
    await expect(enrollOperatorSession(env, { fetcher, createConnection })).rejects.toThrow(/^Session enrollment failed at Clerk instance\.$/);
    expect(createConnection).not.toHaveBeenCalled();
  });

  it("does not query if the session expires while connecting", async () => {
    const { expiry, fetcher, createConnection, connection } = setup();
    const now = vi.fn().mockReturnValueOnce(expiry - 1).mockReturnValueOnce(expiry);
    await expect(enrollOperatorSession(env, { fetcher, createConnection, now }))
      .rejects.toThrow(/^Session enrollment failed at Clerk session\.$/);
    expect(connection.query).not.toHaveBeenCalled();
    expect(connection.end).toHaveBeenCalledOnce();
  });

  it.each([
    [],
    [operatorRole, operatorRole],
    [null],
    [{ ...operatorRole, current_role: "" }],
    [{ ...operatorRole, session_role: "other" }],
    [{ ...operatorRole, rolsuper: true }],
    [{ ...operatorRole, rolcreaterole: true }],
    [{ ...operatorRole, rolcreatedb: true }],
    [{ ...operatorRole, rolbypassrls: true }],
    [{ ...operatorRole, operator_member: false }],
    [{ ...operatorRole, owner_member: true }],
    [{ ...operatorRole, elevated_member: true }],
    [{ ...operatorRole, unexpected_member: true }],
    [{ ...operatorRole, private_table_privileges: true }],
    [{ ...operatorRole, private_sequence_privileges: true }],
    [{ ...operatorRole, private_function_privileges: true }],
    [{ ...operatorRole, unexpected_member: null }],
    [{ ...operatorRole, private_table_privileges: undefined }],
    [{ ...operatorRole, private_sequence_privileges: undefined }],
    [{ ...operatorRole, private_function_privileges: undefined }],
    [{ ...operatorRole, owner_member: null }],
    [{ ...operatorRole, operator_member: undefined }],
  ])("rejects unsafe or incomplete database role evidence %# before enrollment", async (...roleRows) => {
    const { fetcher, createConnection, connection } = setup({ roleRows });
    await expect(enrollOperatorSession(env, { fetcher, createConnection }))
      .rejects.toThrow(new Error(`Session enrollment failed at database enrollment.${reconciliation}`));
    expect(connection.query).toHaveBeenCalledOnce();
    expect(connection.query.mock.calls[0][0]).toContain("pg_catalog.pg_roles");
    expect(connection.end).toHaveBeenCalledOnce();
  });

  it("fails closed on role query errors and never exposes them", async () => {
    const { fetcher, createConnection, connection } = setup();
    connection.query.mockRejectedValue(new Error("dbsecret neon-secret"));
    const output = { log: vi.fn(), error: vi.fn() };
    expect(await runOperatorSessionEnrollmentCli(env, output, { fetcher, createConnection })).toBe(1);
    expect(output.error).toHaveBeenCalledExactlyOnceWith(
      `Session enrollment failed at database enrollment.${reconciliation}`,
    );
    expect(connection.query).toHaveBeenCalledOnce();
    expect(connection.end).toHaveBeenCalledOnce();
  });

  it("reads actual role, transitive membership and schema ownership from PostgreSQL catalogs offline", async () => {
    const { fetcher, createConnection, connection } = setup();
    await enrollOperatorSession(env, { fetcher, createConnection });
    const sql = connection.query.mock.calls[0][0];
    const db = new PGlite();
    try {
      await db.exec(`
        CREATE ROLE operator_login LOGIN;
        CREATE ROLE operator_privileged LOGIN;
        CREATE ROLE harmonise_test_operator NOLOGIN;
        CREATE ROLE private_owner NOLOGIN;
        CREATE ROLE intermediary NOLOGIN;
        CREATE ROLE elevated NOLOGIN CREATEROLE;
        CREATE SCHEMA harmonise_test AUTHORIZATION private_owner;
        GRANT USAGE ON SCHEMA harmonise_test TO harmonise_test_operator;
        GRANT harmonise_test_operator TO operator_login;
        GRANT harmonise_test_operator TO operator_privileged;
        GRANT private_owner TO intermediary;
        GRANT intermediary TO operator_privileged;
        GRANT elevated TO operator_privileged;
        SET SESSION AUTHORIZATION operator_login;
      `);
      expect((await db.query(sql)).rows).toEqual([operatorRole]);
      await db.exec(`
        RESET SESSION AUTHORIZATION;
        SET SESSION AUTHORIZATION operator_privileged;
      `);
      expect((await db.query(sql)).rows).toEqual([{
        ...operatorRole, current_role: "operator_privileged", session_role: "operator_privileged",
        owner_member: true, elevated_member: true, unexpected_member: true,
      }]);
    } finally {
      await db.close();
    }
  }, 30_000);

  it("detects built-in roles and effective default, column, sequence and helper privileges offline", async () => {
    const { fetcher, createConnection, connection } = setup();
    await enrollOperatorSession(env, { fetcher, createConnection });
    const sql = connection.query.mock.calls[0][0];
    const db = new PGlite();
    try {
      await db.exec(`
        CREATE ROLE harmonise_test_operator NOLOGIN;
        CREATE ROLE private_owner NOLOGIN;
        CREATE ROLE clean LOGIN;
        CREATE ROLE default_acl LOGIN;
        CREATE ROLE column_acl LOGIN;
        CREATE ROLE sequence_acl LOGIN;
        CREATE ROLE helper_acl LOGIN;
        CREATE ROLE overload_acl LOGIN;
        CREATE ROLE builtin_acl LOGIN;
        GRANT harmonise_test_operator TO clean, default_acl, column_acl, sequence_acl, helper_acl, overload_acl, builtin_acl;
        GRANT pg_write_all_data TO builtin_acl;
        CREATE SCHEMA harmonise_test AUTHORIZATION private_owner;
        GRANT USAGE ON SCHEMA harmonise_test TO harmonise_test_operator;
        CREATE FUNCTION harmonise_test.create_run(uuid,timestamptz,text[]) RETURNS int LANGUAGE sql AS 'SELECT 1';
        CREATE FUNCTION harmonise_test.enrol_session(uuid,text,text,timestamptz) RETURNS int LANGUAGE sql AS 'SELECT 1';
        CREATE FUNCTION harmonise_test.enrollment_status(uuid,text) RETURNS int LANGUAGE sql AS 'SELECT 1';
        CREATE FUNCTION harmonise_test.run_records(uuid) RETURNS int LANGUAGE sql AS 'SELECT 1';
        CREATE FUNCTION harmonise_test.run_history(uuid) RETURNS int LANGUAGE sql AS 'SELECT 1';
        CREATE FUNCTION harmonise_test.run_history(text) RETURNS int LANGUAGE sql AS 'SELECT 1';
        CREATE FUNCTION harmonise_test.capability_helper() RETURNS int LANGUAGE sql AS 'SELECT 1';
        REVOKE ALL ON FUNCTION harmonise_test.run_history(text), harmonise_test.capability_helper() FROM PUBLIC;
        GRANT EXECUTE ON FUNCTION harmonise_test.run_history(text) TO overload_acl;
        GRANT EXECUTE ON FUNCTION harmonise_test.capability_helper() TO helper_acl;
        ALTER DEFAULT PRIVILEGES IN SCHEMA harmonise_test GRANT SELECT ON TABLES TO default_acl;
        CREATE TABLE harmonise_test.private_data (id int);
        GRANT SELECT (id) ON harmonise_test.private_data TO column_acl;
        CREATE SEQUENCE harmonise_test.private_sequence;
        GRANT USAGE ON SEQUENCE harmonise_test.private_sequence TO sequence_acl;
      `);
      for (const [role, field] of [
        ["clean", null],
        ["default_acl", "private_table_privileges"],
        ["column_acl", "private_table_privileges"],
        ["sequence_acl", "private_sequence_privileges"],
        ["helper_acl", "private_function_privileges"],
        ["overload_acl", "private_function_privileges"],
        ["builtin_acl", "unexpected_member"],
      ] as const) {
        await db.exec(`SET ROLE ${role}`);
        const result = await db.query<Record<string, unknown>>(sql);
        expect(result.rows).toHaveLength(1);
        const evidence = result.rows[0];
        expect(evidence.operator_member).toBe(true);
        if (field) expect(evidence[field]).toBe(true);
        else {
          expect(evidence.unexpected_member).toBe(false);
          expect(evidence.private_table_privileges).toBe(false);
          expect(evidence.private_sequence_privileges).toBe(false);
          expect(evidence.private_function_privileges).toBe(false);
        }
        await db.exec("RESET ROLE");
      }
    } finally {
      await db.close();
    }
  }, 30_000);

  it("rechecks session expiry after the role check", async () => {
    const { expiry, fetcher, createConnection, connection } = setup();
    const now = vi.fn().mockReturnValueOnce(expiry - 1).mockReturnValueOnce(expiry - 1).mockReturnValueOnce(expiry);
    await expect(enrollOperatorSession(env, { fetcher, createConnection, now }))
      .rejects.toThrow(/^Session enrollment failed at Clerk session\.$/);
    expect(connection.query).toHaveBeenCalledOnce();
    expect(connection.end).toHaveBeenCalledOnce();
  });

  it("closes and reports failure for a database conflict without exposing secrets", async () => {
    const { fetcher, createConnection, connection } = setup();
    connection.query.mockResolvedValueOnce({ rows: [operatorRole] }).mockRejectedValueOnce(new Error("dbsecret sk_test_secret"));
    const output = { log: vi.fn(), error: vi.fn() };
    expect(await runOperatorSessionEnrollmentCli(env, output, { fetcher, createConnection })).toBe(1);
    expect(output.error).toHaveBeenCalledWith(`Session enrollment failed at database enrollment.${reconciliation}`);
    expect(output.log).not.toHaveBeenCalled();
    expect(connection.end).toHaveBeenCalledOnce();
  });

  it("fails closed on failed connections, missing results and cleanup errors", async () => {
    for (const failure of ["connect", "query", "end"] as const) {
      const { fetcher, createConnection, connection } = setup();
      if (failure === "connect") connection.connect.mockRejectedValue(new Error("secret"));
      if (failure === "query") connection.query.mockResolvedValueOnce({ rows: [operatorRole] }).mockResolvedValueOnce({ rows: [] });
      if (failure === "end") connection.end.mockRejectedValue(new Error("secret"));
      const stage = failure === "end" ? "database cleanup" : "database enrollment";
      await expect(enrollOperatorSession(env, { fetcher, createConnection }))
        .rejects.toThrow(new Error(`Session enrollment failed at ${stage}.${reconciliation}`));
      expect(connection.end).toHaveBeenCalledOnce();
    }
  });

  it.each([
    ["/v1/instance", "Clerk instance"],
    ["/v1/users", "Clerk account"],
    ["/v1/sessions/sess_123", "Clerk session"],
    [projectPath, "Neon verification"],
  ])("reports a fixed %s failure stage without exposing transport errors", async (path, stage) => {
    const { fetcher: valid, createConnection } = setup();
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      if (new URL(String(input)).pathname === path) throw new Error("sk_test_secret neon-secret dbsecret");
      return valid(input, init);
    });
    const output = { log: vi.fn(), error: vi.fn() };
    expect(await runOperatorSessionEnrollmentCli(env, output, { fetcher, createConnection })).toBe(1);
    expect(output.error).toHaveBeenCalledExactlyOnceWith(`Session enrollment failed at ${stage}.`);
    expect(output.log).not.toHaveBeenCalled();
    expect(createConnection).not.toHaveBeenCalled();
  });

  it("reports configuration and cleanup stages without exposing credentials", async () => {
    const output = { log: vi.fn(), error: vi.fn() };
    expect(await runOperatorSessionEnrollmentCli({ ...env, NEON_API_KEY: "" }, output)).toBe(1);
    expect(output.error).toHaveBeenLastCalledWith("Session enrollment failed at configuration.");
    const { fetcher, createConnection, connection } = setup();
    connection.end.mockRejectedValue(new Error("dbsecret neon-secret"));
    expect(await runOperatorSessionEnrollmentCli(env, output, { fetcher, createConnection })).toBe(1);
    expect(output.error).toHaveBeenLastCalledWith(`Session enrollment failed at database cleanup.${reconciliation}`);
    expect(output.log).not.toHaveBeenCalled();
  });

  it("reports both the primary failure and cleanup failure without exposing either error", async () => {
    const { fetcher, createConnection, connection } = setup();
    connection.query.mockResolvedValueOnce({ rows: [operatorRole] }).mockRejectedValueOnce(new Error("dbsecret"));
    connection.end.mockRejectedValue(new Error("neon-secret"));
    const output = { log: vi.fn(), error: vi.fn() };
    expect(await runOperatorSessionEnrollmentCli(env, output, { fetcher, createConnection })).toBe(1);
    expect(output.error).toHaveBeenCalledExactlyOnceWith(
      `Session enrollment failed at database enrollment and database cleanup.${reconciliation}`,
    );
    expect(output.log).not.toHaveBeenCalled();
  });

  it("warns about reconciliation when cleanup fails after a session error", async () => {
    const { expiry, fetcher, createConnection, connection } = setup();
    const now = vi.fn().mockReturnValueOnce(expiry - 1).mockReturnValueOnce(expiry);
    connection.end.mockRejectedValue(new Error("dbsecret"));
    await expect(enrollOperatorSession(env, { fetcher, createConnection, now }))
      .rejects.toThrow(new Error(`Session enrollment failed at Clerk session and database cleanup.${reconciliation}`));
    expect(connection.query).not.toHaveBeenCalled();
  });

  it("only reports generic success", async () => {
    const { fetcher, createConnection } = setup();
    const output = { log: vi.fn(), error: vi.fn() };
    expect(await runOperatorSessionEnrollmentCli(env, output, { fetcher, createConnection })).toBe(0);
    expect(output.log).toHaveBeenCalledWith("Session enrollment completed.");
    expect(output.error).not.toHaveBeenCalled();
  });
});
