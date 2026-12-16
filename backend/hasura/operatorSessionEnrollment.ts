import { pathToFileURL } from "node:url";
import pg from "pg";
import { createClerkFixtureReader, createClerkInstanceReader, createClerkSessionReader } from "./clerkFixtureReader.ts";

type EnrollmentConnection = {
  connect(): Promise<unknown>;
  query(sql: string, values?: string[]): Promise<{ rows: unknown[] }>;
  end(): Promise<void>;
};

type EnrollmentDependencies = {
  fetcher?: typeof fetch;
  createConnection?: (config: pg.ClientConfig) => EnrollmentConnection;
  now?: () => number;
};

type EnrollmentStage =
  | "configuration"
  | "Clerk instance"
  | "Clerk account"
  | "Clerk session"
  | "Neon verification"
  | "database enrollment"
  | "database cleanup";

class EnrollmentFailure extends Error {
  constructor(stage: EnrollmentStage, cleanupFailed: boolean) {
    const warning = stage === "database enrollment" || stage === "database cleanup" || cleanupFailed
      ? " Enrollment may have committed; reconcile operator-side before retrying."
      : "";
    super(`Session enrollment failed at ${stage}${cleanupFailed ? " and database cleanup" : ""}.${warning}`);
  }
}

const ENROLL_SQL = "SELECT harmonise_test.enrol_session($1::uuid, $2::text, $3::text, $4::timestamptz)";
const OPERATOR_IDENTITY_SQL = `SELECT
  current_user::text AS current_role, session_user::text AS session_role,
  login.rolsuper, login.rolcreaterole, login.rolcreatedb, login.rolbypassrls,
  pg_catalog.pg_has_role(login.oid, operator_role.oid, 'MEMBER') AS operator_member,
  pg_catalog.pg_has_role(login.oid, private_schema.nspowner, 'MEMBER') AS owner_member,
  EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles AS reachable
    WHERE pg_catalog.pg_has_role(login.oid, reachable.oid, 'MEMBER')
      AND (reachable.rolsuper OR reachable.rolcreaterole OR reachable.rolcreatedb OR reachable.rolbypassrls)
  ) AS elevated_member,
  EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles AS reachable
    WHERE reachable.oid <> login.oid AND reachable.oid <> operator_role.oid
      AND pg_catalog.pg_has_role(login.oid, reachable.oid, 'MEMBER')
  ) AS unexpected_member,
  EXISTS (
    SELECT 1 FROM pg_catalog.pg_class AS relation
    WHERE relation.relnamespace = private_schema.oid
      AND CASE WHEN relation.relkind IN ('r', 'p', 'v', 'm', 'f') THEN (
        pg_catalog.has_table_privilege(login.oid, relation.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        OR pg_catalog.has_any_column_privilege(login.oid, relation.oid, 'SELECT,INSERT,UPDATE,REFERENCES')
        OR CASE WHEN pg_catalog.current_setting('server_version_num')::integer >= 170000
          THEN pg_catalog.has_table_privilege(login.oid, relation.oid, 'MAINTAIN') ELSE false END
      ) ELSE false END
  ) AS private_table_privileges,
  EXISTS (
    SELECT 1 FROM pg_catalog.pg_class AS relation
    WHERE relation.relnamespace = private_schema.oid
      AND CASE WHEN relation.relkind = 'S'
        THEN pg_catalog.has_sequence_privilege(login.oid, relation.oid, 'USAGE,SELECT,UPDATE') ELSE false END
  ) AS private_sequence_privileges,
  EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc AS routine
    WHERE routine.pronamespace = private_schema.oid
      AND pg_catalog.has_function_privilege(login.oid, routine.oid, 'EXECUTE')
      AND NOT EXISTS (
        SELECT 1 FROM pg_catalog.unnest(ARRAY[
          pg_catalog.to_regprocedure('harmonise_test.create_run(pg_catalog.uuid,pg_catalog.timestamptz,pg_catalog.text[])'),
          pg_catalog.to_regprocedure('harmonise_test.enrol_session(pg_catalog.uuid,pg_catalog.text,pg_catalog.text,pg_catalog.timestamptz)'),
          pg_catalog.to_regprocedure('harmonise_test.enrollment_status(pg_catalog.uuid,pg_catalog.text)'),
          pg_catalog.to_regprocedure('harmonise_test.run_records(pg_catalog.uuid)'),
          pg_catalog.to_regprocedure('harmonise_test.run_history(pg_catalog.uuid)'),
          pg_catalog.to_regprocedure('harmonise_test.reconcile_run(pg_catalog.uuid)'),
          pg_catalog.to_regprocedure('harmonise_test.complete_run(pg_catalog.uuid)'),
          pg_catalog.to_regprocedure('harmonise_test.cleanup_run(pg_catalog.uuid)')
        ]) AS allowed(routine_oid)
        WHERE allowed.routine_oid::oid = routine.oid
      )
  ) AS private_function_privileges
FROM pg_catalog.pg_roles AS login
JOIN pg_catalog.pg_roles AS operator_role ON operator_role.rolname = 'harmonise_test_operator'
JOIN pg_catalog.pg_namespace AS private_schema ON private_schema.nspname = 'harmonise_test'
WHERE login.rolname = current_user`;
const PROJECT = "snowy-frog-04228173";
const BRANCH = "br-shy-flower-bjkkupp1";
const DATABASE = "neondb";
const APPROVED_USERS = new Set([
  "user_3NCFaE9CfjuK2zfTFxlk1DM4yWd",
  "user_3NCHELukSMVhUMljqjxzWVcOUck",
  "user_3NCHYu2ESwFuPGbXeAV9OX45xGl",
]);

function databaseUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Invalid operator database configuration.");
  }
  const modes = url.searchParams.getAll("sslmode");
  if ((url.protocol !== "postgres:" && url.protocol !== "postgresql:") ||
      !url.hostname || !url.username || url.pathname !== `/${DATABASE}` || url.hash ||
      (url.port !== "" && url.port !== "5432") ||
      [...url.searchParams.keys()].some((key) => key !== "sslmode") ||
      modes.length > 1 || modes.some((mode) => mode !== "verify-full")) {
    throw new Error("Invalid operator database configuration.");
  }
  url.searchParams.delete("sslmode");
  url.port = "5432";
  return url;
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Incomplete Neon evidence.");
  }
  return value as Record<string, unknown>;
}

async function verifyOperatorRole(client: EnrollmentConnection): Promise<void> {
  const result = await client.query(OPERATOR_IDENTITY_SQL);
  if (!Array.isArray(result.rows) || result.rows.length !== 1) {
    throw new Error("Operator role evidence missing or ambiguous.");
  }
  const role = record(result.rows[0]);
  if (typeof role.current_role !== "string" || role.current_role.length === 0 ||
      role.current_role !== role.session_role ||
      role.rolsuper !== false || role.rolcreaterole !== false ||
      role.rolcreatedb !== false || role.rolbypassrls !== false ||
      role.operator_member !== true || role.owner_member !== false || role.elevated_member !== false ||
      role.unexpected_member !== false || role.private_table_privileges !== false ||
      role.private_sequence_privileges !== false || role.private_function_privileges !== false) {
    throw new Error("Operator role is not restricted.");
  }
}

async function verifyNeonTarget(url: URL, apiKey: string, fetcher: typeof fetch): Promise<void> {
  const projectPath = `/projects/${PROJECT}`;
  const branchPath = `${projectPath}/branches/${BRANCH}`;
  async function read(path: string): Promise<Record<string, unknown>> {
    const response = await fetcher(`https://console.neon.tech/api/v2${path}`, {
      method: "GET",
      headers: { authorization: `Bearer ${apiKey}` },
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error("Neon request failed.");
    const payload = record(await response.json());
    // Neither list endpoint is paginated; a cursor would make uniqueness unverifiable.
    if (payload.pagination != null) {
      const pagination = record(payload.pagination);
      if (Object.values(pagination).some((value) => value !== null && value !== "")) {
        throw new Error("Incomplete Neon list evidence.");
      }
    }
    return payload;
  }

  const project = record((await read(projectPath)).project);
  if (project.id !== PROJECT) throw new Error("Neon project mismatch.");
  const branch = record((await read(branchPath)).branch);
  if (branch.id !== BRANCH || branch.project_id !== PROJECT) throw new Error("Neon branch mismatch.");
  const databases = (await read(`${branchPath}/databases`)).databases;
  if (!Array.isArray(databases) || databases.length === 0) throw new Error("Neon databases missing.");
  const parsedDatabases = databases.map((value: unknown) => {
    const database = record(value);
    if (database.branch_id !== BRANCH || typeof database.name !== "string" || !database.name ||
        typeof database.id !== "number" || !Number.isSafeInteger(database.id) || database.id <= 0) {
      throw new Error("Invalid Neon database.");
    }
    return { name: database.name, id: database.id };
  });
  if (new Set(parsedDatabases.map((database) => database.id)).size !== parsedDatabases.length ||
      new Set(parsedDatabases.map((database) => database.name)).size !== parsedDatabases.length ||
      parsedDatabases.filter((database) => database.name === DATABASE).length !== 1) {
    throw new Error("Ambiguous Neon database.");
  }

  const endpoints = (await read(`${branchPath}/endpoints`)).endpoints;
  if (!Array.isArray(endpoints) || endpoints.length === 0) throw new Error("Neon endpoints missing.");
  const parsedEndpoints = endpoints.map((value: unknown) => {
    const endpoint = record(value);
    if (endpoint.project_id !== PROJECT || endpoint.branch_id !== BRANCH ||
        typeof endpoint.id !== "string" || !/^ep-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(endpoint.id) ||
        typeof endpoint.host !== "string" ||
        !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(endpoint.host) ||
        endpoint.host.split(".")[0] !== endpoint.id ||
        (endpoint.type !== "read_only" && endpoint.type !== "read_write") ||
        typeof endpoint.disabled !== "boolean") {
      throw new Error("Invalid Neon endpoint.");
    }
    if (endpoint.hosts !== undefined) {
      const hosts = record(endpoint.hosts);
      const direct = endpoint.type === "read_write" ? hosts.read_write_host : hosts.read_only_host;
      const pooled = endpoint.type === "read_write" ? hosts.read_write_pooled_host : hosts.read_only_pooled_host;
      if ((direct !== undefined && direct !== endpoint.host) || pooled === endpoint.host) {
        throw new Error("Ambiguous Neon endpoint host.");
      }
    }
    return { id: endpoint.id, host: endpoint.host, type: endpoint.type, disabled: endpoint.disabled };
  });
  const writable = parsedEndpoints.filter((endpoint) => endpoint.type === "read_write" && !endpoint.disabled);
  if (new Set(parsedEndpoints.map((endpoint) => endpoint.id)).size !== parsedEndpoints.length ||
      new Set(parsedEndpoints.map((endpoint) => endpoint.host)).size !== parsedEndpoints.length ||
      writable.length !== 1 || writable[0].host !== url.hostname) {
    throw new Error("Neon endpoint mismatch.");
  }
}

async function enrollOperatorSession(
  env: NodeJS.ProcessEnv,
  dependencies: EnrollmentDependencies = {},
): Promise<void> {
  let stage: EnrollmentStage = "configuration";
  let cleanupFailed = false;
  try {
    const { HARMONISE_ENROLL_CONFIRMATION: confirmation, HARMONISE_ENROLL_DATABASE_URL: dbUrl,
      HARMONISE_ENROLL_RUN_ID: runId, HARMONISE_ENROLL_SESSION_ID: sessionId,
      HARMONISE_ENROLL_USER_ID: userId, HARMONISE_ENROLL_EMAIL: email,
      HARMONISE_ENROLL_CLERK_INSTANCE_ID: instanceId, CLERK_SECRET_KEY: secret,
      NEON_API_KEY: neonKey } = env;
    if (confirmation !== "YES_OPERATOR_ONLY" || !dbUrl ||
        !runId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(runId) ||
        !sessionId || !/^sess_[A-Za-z0-9]+$/.test(sessionId) ||
        !userId || !APPROVED_USERS.has(userId) ||
        !email || !/^[^\s@]+@[^\s@]+$/.test(email) ||
        !instanceId || !/^ins_[A-Za-z0-9]+$/.test(instanceId) ||
        !secret || !/^sk_test_\S+$/.test(secret) || !neonKey || !/^\S+$/.test(neonKey)) {
      throw new Error("Incomplete enrollment configuration.");
    }
    const url = databaseUrl(dbUrl);
    const fetcher = dependencies.fetcher ?? fetch;
    stage = "Clerk instance";
    const instance = await createClerkInstanceReader(secret, fetcher)();
    if (instance.id !== instanceId || instance.development !== true) {
      throw new Error("Clerk instance mismatch.");
    }
    stage = "Clerk account";
    const account = await createClerkFixtureReader(secret, fetcher)(email);
    if (account.id !== userId || account.primaryEmail.toLowerCase() !== email.toLowerCase()) {
      throw new Error("Clerk account mismatch.");
    }
    stage = "Clerk session";
    const session = await createClerkSessionReader(secret, fetcher)(sessionId, userId);
    stage = "Neon verification";
    await verifyNeonTarget(url, neonKey, fetcher);
    stage = "Clerk session";
    const now = dependencies.now ?? Date.now;
    const verifiedAt = now();
    if (!Number.isFinite(verifiedAt) || session.expiresAt <= verifiedAt) {
      throw new Error("Session expired.");
    }
    const expiresAt = new Date(session.expiresAt).toISOString();
    stage = "database enrollment";
    const client = (dependencies.createConnection ?? ((config) => new pg.Client(config)))({
      connectionString: url.toString(),
      ssl: { rejectUnauthorized: true },
      connectionTimeoutMillis: 10_000,
      statement_timeout: 30_000,
      query_timeout: 35_000,
    });
    let failed = false;
    try {
      await client.connect();
      stage = "Clerk session";
      const currentTime = now();
      if (!Number.isFinite(currentTime) || session.expiresAt <= currentTime) {
        throw new Error("Session expired.");
      }
      stage = "database enrollment";
      await verifyOperatorRole(client);
      stage = "Clerk session";
      const beforeEnrollment = now();
      if (!Number.isFinite(beforeEnrollment) || session.expiresAt <= beforeEnrollment) {
        throw new Error("Session expired.");
      }
      stage = "database enrollment";
      const result = await client.query(ENROLL_SQL, [runId, session.id, session.userId, expiresAt]);
      if (!Array.isArray(result.rows) || result.rows.length !== 1) {
        throw new Error("Invalid enrollment result.");
      }
    } catch (error) {
      failed = true;
      throw error;
    } finally {
      try {
        await client.end();
      } catch {
        if (failed) cleanupFailed = true;
        else stage = "database cleanup";
        throw new Error("Database cleanup failed.");
      }
    }
  } catch {
    throw new EnrollmentFailure(stage, cleanupFailed);
  }
}

async function runOperatorSessionEnrollmentCli(
  env: NodeJS.ProcessEnv,
  output: Pick<Console, "log" | "error">,
  dependencies: EnrollmentDependencies = {},
): Promise<number> {
  try {
    await enrollOperatorSession(env, dependencies);
    output.log("Session enrollment completed.");
    return 0;
  } catch (error) {
    output.error(error instanceof EnrollmentFailure ? error.message : "Session enrollment failed.");
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runOperatorSessionEnrollmentCli(process.env, console);
}

export { databaseUrl, enrollOperatorSession, runOperatorSessionEnrollmentCli, verifyNeonTarget, verifyOperatorRole };
export type { EnrollmentConnection, EnrollmentDependencies };
