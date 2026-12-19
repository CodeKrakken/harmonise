import { randomUUID } from "node:crypto";
import {
  readFileSync, renameSync, statSync, unlinkSync, writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";

import type { AccountType } from "../../shared.types";
import { createMarketplaceTokenProvider } from "./marketplaceSessions";
import { verifyMarketplaceEnrollment } from "./marketplaceEnrollmentReadback";
import {
  databaseUrl, enrollOperatorSession, verifyNeonTarget, verifyOperatorRole,
} from "./operatorSessionEnrollment";
import type { EnrollmentConnection, EnrollmentDependencies } from "./operatorSessionEnrollment";

const ROLES: AccountType[] = ["band", "promoter", "venue"];
const ACCOUNTS: Record<AccountType, string> = {
  band: "user_3NCFaE9CfjuK2zfTFxlk1DM4yWd",
  promoter: "user_3NCHELukSMVhUMljqjxzWVcOUck",
  venue: "user_3NCHYu2ESwFuPGbXeAV9OX45xGl",
};
const ENV_FILE = fileURLToPath(new URL("../../frontend/.env.test.local", import.meta.url));
const TARGET_SQL = `SELECT current_setting('neon.project_id', true) AS project,
  current_setting('neon.branch_id', true) AS branch, current_database() AS database,
  current_user AS role, session_user AS session_role`;
const RUNTIME_PRIVILEGES_SQL = `SELECT pg_role.rolsuper, pg_role.rolcreaterole, pg_role.rolcreatedb, pg_role.rolbypassrls,
  pg_catalog.pg_has_role(pg_role.oid, pg_catalog.to_regrole('harmonise_test_operator'), 'MEMBER') AS operator_member,
  pg_catalog.pg_has_role(pg_role.oid, pg_catalog.to_regrole('neondb_owner'), 'MEMBER') AS owner_member,
  EXISTS (SELECT 1 FROM pg_catalog.pg_class relation
    JOIN pg_catalog.pg_namespace schema ON schema.oid = relation.relnamespace
    WHERE schema.nspname = 'harmonise_test' AND relation.relname = 'sessions'
      AND pg_catalog.has_table_privilege(pg_role.oid, relation.oid, 'SELECT')) AS private_table_read,
  EXISTS (SELECT 1 FROM pg_catalog.pg_proc routine
    JOIN pg_catalog.pg_namespace schema ON schema.oid = routine.pronamespace
    WHERE schema.nspname = 'harmonise_test' AND routine.proname = 'create_run'
      AND pg_catalog.has_function_privilege(pg_role.oid, routine.oid, 'EXECUTE')) AS create_run,
  EXISTS (SELECT 1 FROM pg_catalog.pg_proc routine
    JOIN pg_catalog.pg_namespace schema ON schema.oid = routine.pronamespace
    WHERE schema.nspname = 'harmonise_test' AND routine.proname = 'enrol_session'
      AND pg_catalog.has_function_privilege(pg_role.oid, routine.oid, 'EXECUTE')) AS enrol,
  EXISTS (SELECT 1 FROM pg_catalog.pg_proc routine
    JOIN pg_catalog.pg_namespace schema ON schema.oid = routine.pronamespace
    WHERE schema.nspname = 'harmonise_test' AND routine.proname = 'complete_run'
      AND pg_catalog.has_function_privilege(pg_role.oid, routine.oid, 'EXECUTE')) AS complete_run,
  EXISTS (SELECT 1 FROM pg_catalog.pg_proc routine
    JOIN pg_catalog.pg_namespace schema ON schema.oid = routine.pronamespace
    WHERE schema.nspname = 'harmonise_test' AND routine.proname = 'cleanup_run'
      AND pg_catalog.has_function_privilege(pg_role.oid, routine.oid, 'EXECUTE')) AS cleanup_run,
  EXISTS (SELECT 1 FROM pg_catalog.pg_proc routine
    JOIN pg_catalog.pg_namespace schema ON schema.oid = routine.pronamespace
    WHERE schema.nspname = 'harmonise_test' AND routine.proname = 'reconcile_run'
      AND pg_catalog.has_function_privilege(pg_role.oid, routine.oid, 'EXECUTE')) AS reconcile_run
FROM pg_catalog.pg_roles AS pg_role WHERE pg_role.rolname = current_user`;
const TEST_FUNCTIONS = [
  "test_apply_to_slot", "test_cancel_event", "test_complete_event", "test_decline_applications",
  "test_edit_event", "test_invite_application", "test_publish_event", "test_request_venue",
  "test_respond_to_invitation", "test_respond_to_venue_request", "test_save_venue_availability",
  "test_create_ticket_type", "test_reserve_tickets", "test_submit_review", "test_submit_venue_review",
];
const SNAPSHOT_SQL = `SELECT
  (SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.id), '[]'::jsonb) FROM public.user_accounts r) AS user_accounts,
  (SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.id), '[]'::jsonb) FROM public.profiles r) AS profiles,
  (SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.profile_id), '[]'::jsonb) FROM public.band_profiles r) AS band_profiles,
  (SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.profile_id), '[]'::jsonb) FROM public.promoter_profiles r) AS promoter_profiles,
  (SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.profile_id), '[]'::jsonb) FROM public.venue_profiles r) AS venue_profiles,
  (SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.id), '[]'::jsonb) FROM public.events r) AS events,
  (SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.id), '[]'::jsonb) FROM public.performance_slots r) AS performance_slots,
  (SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.id), '[]'::jsonb) FROM public.gig_applications r) AS gig_applications,
  (SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.id), '[]'::jsonb) FROM public.confirmed_bookings r) AS confirmed_bookings,
  (SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.venue_id), '[]'::jsonb) FROM public.venue_availability r) AS venue_availability,
  (SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.id), '[]'::jsonb) FROM public.venue_booking_requests r) AS venue_booking_requests,
  (SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.id), '[]'::jsonb) FROM public.reviews r) AS reviews,
  (SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.id), '[]'::jsonb) FROM public.ticket_types r) AS ticket_types,
  (SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.profile_id), '[]'::jsonb) FROM public.ticketing_grants r) AS ticketing_grants,
  (SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.id), '[]'::jsonb) FROM public.ticket_reservations r) AS ticket_reservations`;

type Snapshot = Record<string, unknown>;
type LifecycleDependencies = EnrollmentDependencies & {
  createConnection?: (config: pg.ClientConfig) => EnrollmentConnection;
};
type PreparedMarketplaceRun = {
  runId: string;
  baseline: Snapshot;
  tokenProvider: Awaited<ReturnType<typeof createMarketplaceTokenProvider>>;
};

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Marketplace run evidence is incomplete.");
  }
  return value as Record<string, unknown>;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value).sort(([first], [second]) => first.localeCompare(second));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function persistRunId(runId: string): void {
  const contents = readFileSync(ENV_FILE, "utf8");
  const fileMode = statSync(ENV_FILE).mode & 0o777;
  if ((fileMode & 0o077) !== 0) throw new Error("The private test environment file permissions are too broad.");
  const key = "HARMONISE_ENROLL_RUN_ID";
  const line = new RegExp(`^${key}=.*$`, "m");
  const updated = line.test(contents)
    ? contents.replace(line, `${key}=${runId.replaceAll("-", "")}`)
    : `${contents.endsWith("\n") ? contents : `${contents}\n`}${key}=${runId.replaceAll("-", "")}\n`;
  const temporary = `${ENV_FILE}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, updated, { mode: 0o600, flag: "wx" });
    renameSync(temporary, ENV_FILE);
  } finally {
    try {
      unlinkSync(temporary);
    } catch {
      // The rename already consumed the temporary file.
    }
  }
  process.env.HARMONISE_ENROLL_RUN_ID = runId.replaceAll("-", "");
}

function connection(
  env: NodeJS.ProcessEnv,
  key: string,
  dependencies: LifecycleDependencies,
): EnrollmentConnection {
  const value = env[key];
  if (!value) throw new Error(`Missing ${key}.`);
  return (dependencies.createConnection ?? ((config) => new pg.Client(config)))({
    connectionString: value,
    ssl: { rejectUnauthorized: true },
    connectionTimeoutMillis: 10_000,
    statement_timeout: 30_000,
    query_timeout: 35_000,
  });
}

async function assertDatabaseTarget(
  client: EnrollmentConnection,
  expectedRole: "operator" | "runtime",
): Promise<void> {
  const result = await client.query(TARGET_SQL);
  if (!Array.isArray(result.rows) || result.rows.length !== 1) {
    throw new Error("Connected Neon identity is missing.");
  }
  const row = object(result.rows[0]);
  const expectedLogin = expectedRole === "runtime" ? "harmonise_test_runtime" : row.role;
  if (row.project !== "snowy-frog-04228173" || row.branch !== "br-shy-flower-bjkkupp1" ||
      row.database !== "neondb" || typeof row.role !== "string" ||
      row.role !== expectedLogin || row.session_role !== row.role) {
    throw new Error("Connected Neon identity does not match the approved test target.");
  }
  if (expectedRole === "runtime") {
    const privileges = await client.query(RUNTIME_PRIVILEGES_SQL);
    if (!Array.isArray(privileges.rows) || privileges.rows.length !== 1) {
      throw new Error("Runtime privilege evidence is missing.");
    }
    const role = object(privileges.rows[0]);
    if (role.rolsuper !== false || role.rolcreaterole !== false ||
        role.rolcreatedb !== false || role.rolbypassrls !== false ||
        role.operator_member !== false || role.owner_member !== false ||
        role.private_table_read !== false || role.create_run !== false ||
        role.enrol !== false || role.complete_run !== false ||
        role.cleanup_run !== false || role.reconcile_run !== false) {
      throw new Error("The runtime role has elevated operator or owner privileges.");
    }
  }
}

async function verifyHasuraTestSource(
  env: NodeJS.ProcessEnv,
  fetcher: typeof fetch,
): Promise<void> {
  const endpoint = env.VITE_HASURA_GRAPHQL_ENDPOINT;
  const adminSecret = env.HASURA_GRAPHQL_ADMIN_SECRET;
  if (!endpoint || !adminSecret || new URL(endpoint).hostname !== "harmonise-test.hasura.app") {
    throw new Error("The deployed test Hasura endpoint is not verified.");
  }
  const response = await fetcher(`${new URL(endpoint).origin}/v1/metadata`, {
    method: "POST",
    headers: { "x-hasura-admin-secret": adminSecret, "content-type": "application/json" },
    body: JSON.stringify({ type: "export_metadata", args: {} }),
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error("Hasura metadata could not be verified.");
  const metadata = object(await response.json());
  if (metadata.version !== 3 || !Array.isArray(metadata.sources) || metadata.sources.length !== 1) {
    throw new Error("The existing Hasura test source is missing or ambiguous.");
  }
  const source = object(metadata.sources[0]);
  const configuration = object(source.configuration);
  const connectionInfo = object(configuration.connection_info);
  const databaseUrl = object(connectionInfo.database_url);
  if (source.name !== "default" || source.kind !== "postgres" ||
      databaseUrl.from_env !== "HARMONISE_TEST_DATABASE_URL" ||
      !Array.isArray(source.functions)) {
    throw new Error("The existing Hasura test source does not match the approved runtime target.");
  }
  const functions = source.functions.map((value: unknown) => {
    const entry = object(value);
    return { name: entry.function, configuration: entry.configuration };
  });
  for (const name of TEST_FUNCTIONS) {
    const matches = functions.filter((entry) => {
      const fn = typeof entry.name === "object" && entry.name !== null
        ? object(entry.name).name
        : entry.name;
      return fn === name;
    });
    if (matches.length !== 1) throw new Error("Reviewed test-only Hasura functions are incomplete.");
    const functionConfig = object(matches[0].configuration);
    if (functionConfig.exposed_as !== "mutation" || functionConfig.session_argument !== "hasura_session") {
      throw new Error("A test mutation is not bound to the trusted Hasura session.");
    }
  }
}

async function readSnapshot(client: EnrollmentConnection): Promise<Snapshot> {
  const result = await client.query(SNAPSHOT_SQL);
  if (!Array.isArray(result.rows) || result.rows.length !== 1) {
    throw new Error("Marketplace baseline snapshot is incomplete.");
  }
  return object(result.rows[0]);
}

async function reconcile(client: EnrollmentConnection, runId: string): Promise<void> {
  const result = await client.query("SELECT * FROM harmonise_test.reconcile_run($1::uuid)", [runId]);
  if (!Array.isArray(result.rows) || result.rows.length !== 0) {
    throw new Error("Marketplace run reconciliation found uncertain provenance; cleanup is blocked.");
  }
}

async function closeAndCleanup(
  env: NodeJS.ProcessEnv,
  runId: string,
  dependencies: LifecycleDependencies,
): Promise<void> {
  const apiKey = env.NEON_API_KEY;
  const operatorUrl = env.HARMONISE_ENROLL_DATABASE_URL;
  if (!apiKey || !operatorUrl) throw new Error("Marketplace cleanup configuration is incomplete.");
  const url = databaseUrl(operatorUrl);
  await verifyNeonTarget(url, apiKey, dependencies.fetcher ?? fetch);
  const client = connection({ ...env, HARMONISE_ENROLL_DATABASE_URL: url.toString() },
    "HARMONISE_ENROLL_DATABASE_URL", dependencies);
  try {
    await client.connect();
    await assertDatabaseTarget(client, "operator");
    await verifyOperatorRole(client);
    await reconcile(client, runId);
    await client.query("SELECT harmonise_test.complete_run($1::uuid)", [runId]);
    await client.query("SELECT harmonise_test.cleanup_run($1::uuid)", [runId]);
    await reconcile(client, runId);
  } finally {
    await client.end();
  }
}

async function prepareMarketplaceRun(
  env: NodeJS.ProcessEnv,
  emails: Record<AccountType, string>,
  dependencies: LifecycleDependencies = {},
): Promise<PreparedMarketplaceRun> {
  const apiKey = env.NEON_API_KEY;
  const operatorUrl = env.HARMONISE_ENROLL_DATABASE_URL;
  const runtimeUrl = env.HARMONISE_TEST_DATABASE_URL;
  const secretKey = env.CLERK_SECRET_KEY;
  if (!apiKey || !operatorUrl || !runtimeUrl || !secretKey ||
      env.HARMONISE_ENROLL_CONFIRMATION !== "YES_OPERATOR_ONLY") {
    throw new Error("Verified operator and runtime test configuration is required.");
  }
  const sessions = Object.fromEntries(ROLES.map((role) => [
    role, env[`HARMONISE_TEST_${role.toUpperCase()}_SESSION_ID`] ?? "",
  ])) as Record<AccountType, string>;
  if (ROLES.some((role) => !/^sess_[A-Za-z0-9]+$/.test(sessions[role])) ||
      new Set(ROLES.map((role) => sessions[role])).size !== 3) {
    throw new Error("Three distinct fresh Clerk sessions are required.");
  }

  const fetcher = dependencies.fetcher ?? fetch;
  await verifyHasuraTestSource(env, fetcher);
  const operatorDatabaseUrl = databaseUrl(operatorUrl);
  await verifyNeonTarget(operatorDatabaseUrl, apiKey, fetcher);
  const runtimeClient = connection(env, "HARMONISE_TEST_DATABASE_URL", dependencies);
  let baseline: Snapshot;
  try {
    await runtimeClient.connect();
    await assertDatabaseTarget(runtimeClient, "runtime");
    baseline = await readSnapshot(runtimeClient);
  } finally {
    await runtimeClient.end();
  }

  const runUuid = randomUUID();
  const runId = runUuid.replaceAll("-", "");
  const operatorClient = connection(
    { ...env, HARMONISE_ENROLL_DATABASE_URL: operatorDatabaseUrl.toString() },
    "HARMONISE_ENROLL_DATABASE_URL",
    dependencies,
  );
  let created = false;
  try {
    await operatorClient.connect();
    await assertDatabaseTarget(operatorClient, "operator");
    await verifyOperatorRole(operatorClient);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 4 * 60 * 60 * 1000).toISOString();
    const accounts = `{${ROLES.map((role) => ACCOUNTS[role]).join(",")}}`;
    await operatorClient.query(
      "SELECT harmonise_test.create_run($1::uuid,$2::timestamptz,$3::text[])",
      [runUuid, expiresAt, accounts],
    );
    created = true;
    persistRunId(runUuid);
    await reconcile(operatorClient, runUuid);
  } catch (error) {
    if (created) {
      try {
        await closeAndCleanup(env, runUuid, dependencies);
      } catch (cleanupError) {
        throw new AggregateError([error, cleanupError], "Marketplace run setup failed and safe cleanup was blocked.");
      }
    }
    throw error;
  } finally {
    await operatorClient.end();
  }

  try {
    const instanceResponse = await fetcher("https://api.clerk.com/v1/instance", {
      headers: { authorization: `Bearer ${secretKey}`, "Clerk-API-Version": "2024-10-01" },
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    if (!instanceResponse.ok) throw new Error("Clerk Development instance could not be verified.");
    const instance = object(await instanceResponse.json());
    if (instance.environment_type !== "development" ||
        typeof instance.id !== "string" || !/^ins_[A-Za-z0-9]+$/.test(instance.id)) {
      throw new Error("Clerk Development instance identity does not match.");
    }

    for (const role of ROLES) {
      await enrollOperatorSession({
        ...env,
        HARMONISE_ENROLL_DATABASE_URL: operatorUrl,
        HARMONISE_ENROLL_RUN_ID: runUuid,
        HARMONISE_ENROLL_SESSION_ID: sessions[role],
        HARMONISE_ENROLL_USER_ID: ACCOUNTS[role],
        HARMONISE_ENROLL_EMAIL: emails[role],
        HARMONISE_ENROLL_CLERK_INSTANCE_ID: instance.id,
      }, dependencies);
    }

    const tokenProvider = await createMarketplaceTokenProvider({
      sessionIds: sessions,
      emails,
      secretKey,
      instanceId: instance.id,
    }, (identities) => verifyMarketplaceEnrollment(env, runId, identities, dependencies), fetcher);
    const verifyClient = connection(env, "HARMONISE_TEST_DATABASE_URL", dependencies);
    try {
      await verifyClient.connect();
      await assertDatabaseTarget(verifyClient, "runtime");
      const afterEnrollment = await readSnapshot(verifyClient);
      if (canonical(afterEnrollment) !== canonical(baseline)) {
        throw new Error("Session enrollment changed application data.");
      }
    } finally {
      await verifyClient.end();
    }
    return { runId: runUuid, baseline, tokenProvider };
  } catch (error) {
    try {
      await closeAndCleanup(env, runUuid, dependencies);
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "Marketplace setup failed and safe cleanup was blocked.");
    }
    throw error;
  }
}

async function finishMarketplaceRun(
  env: NodeJS.ProcessEnv,
  runId: string,
  baseline: Snapshot,
  dependencies: LifecycleDependencies = {},
): Promise<void> {
  await closeAndCleanup(env, runId, dependencies);
  const runtimeClient = connection(env, "HARMONISE_TEST_DATABASE_URL", dependencies);
  try {
    await runtimeClient.connect();
    await assertDatabaseTarget(runtimeClient, "runtime");
    const after = await readSnapshot(runtimeClient);
    if (canonical(after) !== canonical(baseline)) {
      throw new Error("Run-scoped cleanup changed pre-existing test data.");
    }
  } finally {
    await runtimeClient.end();
  }
}

export { finishMarketplaceRun, prepareMarketplaceRun };
export type { PreparedMarketplaceRun, Snapshot };
