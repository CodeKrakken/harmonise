import { assertMatchingDatabaseIdentity } from "./disposableTarget.ts";
import type { DatabaseTarget } from "./disposableTarget";
import { refuseUnpreparedLiveTests } from "./isolatedTestGuard.ts";

type IdentityRow = {
  project: string | null;
  branch: string | null;
  database: string;
  role: string;
  session_role: string;
};

type IdentityConnection = {
  connect(): Promise<unknown>;
  query(sql: string): Promise<{ rows: IdentityRow[] }>;
  end(): Promise<void>;
};

const IDENTITY_SQL = `SELECT
  current_setting('neon.project_id', true) AS project,
  current_setting('neon.branch_id', true) AS branch,
  current_database() AS database,
  current_user AS role,
  session_user AS session_role`;

function assertConnectedIdentity(expected: DatabaseTarget, row: IdentityRow): void {
  if (row.project === null || row.branch === null ||
      row.role !== expected.role || row.session_role !== expected.role) {
    throw new Error("Database identity or session role is unverifiable.");
  }
  assertMatchingDatabaseIdentity(expected, {
    project: row.project,
    branch: row.branch,
    database: row.database,
    role: expected.role,
  });
}

async function connectVerifiedDatabase<T extends IdentityConnection>(
  createConnection: () => T,
  expected: DatabaseTarget,
): Promise<T> {
  refuseUnpreparedLiveTests();
  if (expected.role !== "harmonise_test_runtime") {
    throw new Error("The runtime database connection must not use an owner role.");
  }
  const connection = createConnection();
  try {
    await connection.connect();
    const result = await connection.query(IDENTITY_SQL);
    if (result.rows.length !== 1) throw new Error("Database identity was not returned.");
    assertConnectedIdentity(expected, result.rows[0]);
    throw new Error("Neon connection identity is not independently verified.");
  } catch (error) {
    try {
      await connection.end();
    } catch (closeError) {
      throw new AggregateError([error, closeError], "Database verification and connection cleanup failed.");
    }
    throw error;
  }
}

export { assertConnectedIdentity, connectVerifiedDatabase, IDENTITY_SQL };
export type { IdentityConnection, IdentityRow };
