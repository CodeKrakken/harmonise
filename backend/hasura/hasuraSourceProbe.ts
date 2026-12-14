import { assertConnectedIdentity, IDENTITY_SQL } from "./verifiedDatabase";
import type { IdentityRow } from "./verifiedDatabase";
import { assertMatchingDatabaseIdentity } from "./disposableTarget";
import type { DatabaseTarget } from "./disposableTarget";
import { refuseUnpreparedLiveTests } from "./isolatedTestGuard";

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Hasura returned incomplete evidence.");
  }
  return value as Record<string, unknown>;
}

function checkMetadata(value: unknown): void {
  const response = object(value);
  if (!Number.isSafeInteger(response.resource_version) || Number(response.resource_version) < 1) {
    throw new Error("Hasura metadata resource version is unavailable.");
  }
  const metadata = object(response.metadata);
  if (metadata.version !== 3 || !Array.isArray(metadata.sources) || metadata.sources.length !== 1) {
    throw new Error("Hasura source metadata is incomplete or ambiguous.");
  }
  const source = object(metadata.sources[0]);
  if (source.name !== "default" || source.kind !== "postgres") {
    throw new Error("Hasura default PostgreSQL source is missing.");
  }
  const configuration = object(source.configuration);
  const connection = object(configuration.connection_info);
  if (!connection.database_url) throw new Error("Hasura source connection is missing.");
  if ((configuration.read_replicas !== undefined &&
      (!Array.isArray(configuration.read_replicas) || configuration.read_replicas.length !== 0)) ||
      configuration.connection_template != null ||
      (configuration.connection_set !== undefined &&
      (!Array.isArray(configuration.connection_set) || configuration.connection_set.length !== 0))) {
    throw new Error("Hasura source routing is not independently verified.");
  }
}

function checkConfig(value: unknown): void {
  const config = object(value);
  const jwt = object(config.jwt);
  if (config.is_admin_secret_set !== true || config.is_jwt_set !== true ||
      config.is_auth_hook_set !== false ||
      jwt.claims_namespace !== "https://hasura.io/jwt/claims" || jwt.claims_format !== "json") {
    throw new Error("Hasura authentication configuration does not match.");
  }
}

function checkSourceIdentity(value: unknown, target: DatabaseTarget): void {
  const result = object(value);
  const columns = ["project", "branch", "database", "role", "session_role"];
  const rows = result.result;
  if (result.result_type !== "TuplesOk" || !Array.isArray(rows) ||
      rows.length !== 2 || !Array.isArray(rows[0]) ||
      rows[0].length !== columns.length ||
      columns.some((column, index) => rows[0][index] !== column) ||
      !Array.isArray(rows[1]) || rows[1].length !== columns.length ||
      rows[1].some((item: unknown) => typeof item !== "string")) {
    throw new Error("Hasura source identity is unavailable.");
  }
  const [project, branch, database, role, session_role] = rows[1] as string[];
  const row: IdentityRow = { project, branch, database, role, session_role };
  assertConnectedIdentity(target, row);
}

function createHasuraSourceProbe(
  endpoint: string,
  adminSecret: string,
  target: DatabaseTarget,
  fetcher: typeof fetch = fetch,
): () => Promise<never> {
  return async () => {
    refuseUnpreparedLiveTests();
    assertMatchingDatabaseIdentity(target, target);
    if (target.role !== "harmonise_test_runtime") {
      throw new Error("Hasura requires the restricted runtime role.");
    }
    const url = new URL(endpoint);
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
        url.pathname !== "/" || url.search || url.hash || !adminSecret.trim()) {
      throw new Error("Hasura probe configuration is invalid.");
    }

    async function request(path: string, body?: unknown): Promise<unknown> {
      let response: Response;
      try {
        response = await fetcher(`${url.origin}${path}`, {
          method: body === undefined ? "GET" : "POST",
          headers: { "content-type": "application/json", "x-hasura-admin-secret": adminSecret },
          body: body === undefined ? undefined : JSON.stringify(body),
          redirect: "error",
          signal: AbortSignal.timeout(15_000),
        });
      } catch {
        throw new Error("Hasura read-only probe failed.");
      }
      if (!response.ok) throw new Error(`Hasura read-only probe failed (${response.status}).`);
      try {
        return await response.json();
      } catch {
        throw new Error("Hasura returned invalid evidence.");
      }
    }

    checkConfig(await request("/v1alpha1/config"));
    checkMetadata(await request("/v1/metadata", { type: "export_metadata", version: 2, args: {} }));
    checkSourceIdentity(await request("/v2/query", {
      type: "run_sql",
      args: { source: "default", sql: IDENTITY_SQL, read_only: true },
    }), target);
    throw new Error("Hasura instance identity and metadata storage remain unverified.");
  };
}

export { createHasuraSourceProbe };
