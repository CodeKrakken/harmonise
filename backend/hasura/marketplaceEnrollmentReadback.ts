import pg from "pg";
import type { AccountType } from "../../shared.types";
import { EXISTING_TEST_IDENTITY } from "./disposableLedger.ts";
import { databaseUrl, verifyNeonTarget, verifyOperatorRole } from "./operatorSessionEnrollment.ts";
import type { EnrollmentDependencies } from "./operatorSessionEnrollment";
import type { SessionIdentity } from "./marketplaceSessions";
import { IDENTITY_SQL } from "./verifiedDatabase.ts";

const roles: AccountType[] = ["band", "promoter", "venue"];
const STATUS_SQL = `SELECT user_id, enrolled_at, expires_at
  FROM harmonise_test.enrollment_status($1::uuid, $2::text)`;

function timestamp(value: unknown): number {
  if (!(value instanceof Date) && typeof value !== "string") return NaN;
  return value instanceof Date ? value.getTime() : Date.parse(value);
}

async function verifyMarketplaceEnrollment(
  env: NodeJS.ProcessEnv,
  runId: string,
  identities: Record<AccountType, Pick<SessionIdentity, "userId" | "sessionId" | "expiresAt">>,
  dependencies: EnrollmentDependencies = {},
): Promise<void> {
  try {
    const urlValue = env.HARMONISE_ENROLL_DATABASE_URL;
    const apiKey = env.NEON_API_KEY;
    if (env.HARMONISE_ENROLL_CONFIRMATION !== "YES_OPERATOR_ONLY" ||
        !urlValue || !apiKey || !/^\S+$/.test(apiKey) || !/^[0-9a-f]{32}$/.test(runId)) {
      throw new Error();
    }
    const now = dependencies.now ?? Date.now;
    const checkTime = now();
    if (!Number.isFinite(checkTime) || roles.some((role) => {
      const identity = identities[role];
      return !identity || identity.userId !== EXISTING_TEST_IDENTITY.accounts[role] ||
        !/^sess_[A-Za-z0-9]+$/.test(identity.sessionId) ||
        !Number.isFinite(identity.expiresAt) || identity.expiresAt <= checkTime;
    }) || new Set(roles.map((role) => identities[role].sessionId)).size !== 3) {
      throw new Error();
    }
    const url = databaseUrl(urlValue);
    await verifyNeonTarget(url, apiKey, dependencies.fetcher ?? fetch);
    const client = (dependencies.createConnection ?? ((config) => new pg.Client(config)))({
      connectionString: url.toString(),
      ssl: { rejectUnauthorized: true },
      connectionTimeoutMillis: 10_000,
      statement_timeout: 30_000,
      query_timeout: 35_000,
    });
    try {
      await client.connect();
      const result = await client.query(IDENTITY_SQL);
      if (!Array.isArray(result.rows) || result.rows.length !== 1) throw new Error();
      const identity = result.rows[0];
      if (!identity || typeof identity !== "object" || Array.isArray(identity)) throw new Error();
      const row = identity as Record<string, unknown>;
      if (typeof row.role !== "string" || !row.role || row.session_role !== row.role ||
          row.project !== EXISTING_TEST_IDENTITY.neon.project ||
          row.branch !== EXISTING_TEST_IDENTITY.neon.branch ||
          row.database !== EXISTING_TEST_IDENTITY.neon.database) {
        throw new Error();
      }
      await verifyOperatorRole(client);
      const uuid = `${runId.slice(0, 8)}-${runId.slice(8, 12)}-${runId.slice(12, 16)}-${runId.slice(16, 20)}-${runId.slice(20)}`;
      const expiries: number[] = [];
      for (const role of roles) {
        const status = await client.query(STATUS_SQL, [uuid, identities[role].sessionId]);
        if (!Array.isArray(status.rows) || status.rows.length !== 1) throw new Error();
        const binding = status.rows[0];
        if (!binding || typeof binding !== "object" || Array.isArray(binding)) throw new Error();
        const entry = binding as Record<string, unknown>;
        const enrolledAt = timestamp(entry.enrolled_at);
        const expiresAt = timestamp(entry.expires_at);
        const checkedAt = now();
        if (entry.user_id !== identities[role].userId || !Number.isFinite(checkedAt) ||
            !Number.isFinite(enrolledAt) || enrolledAt > checkedAt ||
            !Number.isFinite(expiresAt) || expiresAt <= checkedAt || expiresAt <= enrolledAt ||
            identities[role].expiresAt <= checkedAt) throw new Error();
        expiries.push(expiresAt);
      }
      const completedAt = now();
      if (!Number.isFinite(completedAt) || expiries.some((expiry) => expiry <= completedAt) ||
          roles.some((role) => identities[role].expiresAt <= completedAt)) throw new Error();
    } finally {
      await client.end();
    }
  } catch {
    throw new Error("Marketplace enrollment readback could not be verified.");
  }
}

export { verifyMarketplaceEnrollment };
