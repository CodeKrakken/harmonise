// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHasuraSourceProbe } from "./hasuraSourceProbe";
import { refuseUnpreparedLiveTests } from "./isolatedTestGuard";
import { IDENTITY_SQL } from "./verifiedDatabase";
import type { DatabaseTarget } from "./disposableTarget";

vi.mock("./isolatedTestGuard", async (importOriginal) => {
  const original = await importOriginal<typeof import("./isolatedTestGuard")>();
  return { ...original, refuseUnpreparedLiveTests: vi.fn() };
});

const target: DatabaseTarget = {
  project: "separate-project", branch: "br-disposable",
  database: "neondb", role: "harmonise_test_runtime",
};
const config = {
  is_admin_secret_set: true, is_jwt_set: true, is_auth_hook_set: false,
  jwt: { claims_namespace: "https://hasura.io/jwt/claims", claims_format: "json" },
};
const source = {
  name: "default", kind: "postgres",
  configuration: { connection_info: { database_url: { from_env: "PG_DATABASE_URL" } } },
};
const metadata = { resource_version: 1, metadata: { version: 3, sources: [source] } };
const identity = {
  result_type: "TuplesOk",
  result: [
    ["project", "branch", "database", "role", "session_role"],
    [target.project, target.branch, target.database, target.role, target.role],
  ],
};

function fetchResponses(overrides: Record<string, unknown> = {}) {
  const responses: Record<string, unknown> = {
    "/v1alpha1/config": config, "/v1/metadata": metadata, "/v2/query": identity, ...overrides,
  };
  return vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin).toBe("https://disposable.example.test");
    expect(init?.redirect).toBe("error");
    return Response.json(responses[url.pathname]);
  });
}

describe("disabled Hasura source probe", () => {
  beforeEach(() => vi.mocked(refuseUnpreparedLiveTests).mockClear());

  it("uses documented read-only operations but never authorizes matching evidence", async () => {
    const fetcher = fetchResponses();
    const probe = createHasuraSourceProbe("https://disposable.example.test", "secret", target, fetcher);
    await expect(probe()).rejects.toThrow(/instance identity and metadata storage remain unverified/);
    expect(refuseUnpreparedLiveTests).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toEqual({
      type: "export_metadata", version: 2, args: {},
    });
    expect(JSON.parse(String(fetcher.mock.calls[2][1]?.body))).toEqual({
      type: "run_sql", args: { source: "default", sql: IDENTITY_SQL, read_only: true },
    });
    expect(fetcher.mock.calls[0][1]?.headers).toEqual({
      "content-type": "application/json", "x-hasura-admin-secret": "secret",
    });
  });

  it("rejects authentication failure and sanitizes transport errors", async () => {
    const denied = vi.fn<typeof fetch>(async () => new Response(null, { status: 403 }));
    await expect(createHasuraSourceProbe("https://disposable.example.test", "secret", target, denied)())
      .rejects.toThrow("(403)");
    const unavailable = vi.fn<typeof fetch>(async () => { throw new Error("secret"); });
    await expect(createHasuraSourceProbe("https://disposable.example.test", "secret", target, unavailable)())
      .rejects.toThrow(/^Hasura read-only probe failed\.$/);
  });

  it("rejects incorrect or ambiguous source mapping and runtime role", async () => {
    const cases: Record<string, unknown>[] = [
      { "/v1/metadata": null },
      { "/v1/metadata": { resource_version: 0, metadata: { version: 3, sources: [source] } } },
      { "/v1/metadata": { resource_version: 1, metadata: { version: 3, sources: [] } } },
      { "/v1/metadata": { resource_version: 1, metadata: { version: 3, sources: [source, source] } } },
      { "/v1/metadata": { resource_version: 1, metadata: { version: 3, sources: [{ ...source, name: "other" }] } } },
      { "/v1/metadata": { resource_version: 1, metadata: { version: 3, sources: [{
        ...source, configuration: { connection_info: { database_url: null } },
      }] } } },
      { "/v1/metadata": { resource_version: 1, metadata: { version: 3, sources: [{ ...source, configuration: { ...source.configuration, read_replicas: [{}] } }] } } },
      { "/v1/metadata": { resource_version: 1, metadata: { version: 3, sources: [{ ...source, configuration: { ...source.configuration, connection_template: {} } }] } } },
      { "/v1/metadata": { resource_version: 1, metadata: { version: 3, sources: [{ ...source, configuration: { ...source.configuration, connection_set: [{}] } }] } } },
      { "/v1/metadata": { resource_version: 1, metadata: { version: 3, sources: [{ ...source, configuration: { ...source.configuration, connection_set: "invalid" } }] } } },
      { "/v2/query": { ...identity, result: [identity.result[0], [target.project, "br-other", target.database, target.role, target.role]] } },
      { "/v2/query": { ...identity, result: [identity.result[0], [target.project, target.branch, "otherdb", target.role, target.role]] } },
      { "/v2/query": { ...identity, result: [identity.result[0], [target.project, target.branch, target.database, "neondb_owner", "neondb_owner"]] } },
      { "/v2/query": { ...identity, result: [identity.result[0], [target.project, target.branch, target.database, target.role, "neondb_owner"]] } },
      { "/v2/query": { ...identity, result: [identity.result[0], [null, target.branch, target.database, target.role, target.role]] } },
    ];
    for (const bad of cases) {
      await expect(createHasuraSourceProbe(
        "https://disposable.example.test", "secret", target, fetchResponses(bad),
      )()).rejects.toThrow();
    }
  });

  it("rejects missing credentials, malformed responses, and unexpected auth configuration", async () => {
    const fetcher = fetchResponses();
    await expect(createHasuraSourceProbe("https://disposable.example.test", "", target, fetcher)()).rejects.toThrow();
    await expect(createHasuraSourceProbe("https://disposable.example.test", "secret",
      { ...target, role: "neondb_owner" }, fetcher)()).rejects.toThrow(/restricted/);
    await expect(createHasuraSourceProbe("https://disposable.example.test", "secret",
      { ...target, branch: "br-shy-flower-bjkkupp1" }, fetcher)()).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
    const badConfig = fetchResponses({ "/v1alpha1/config": { ...config, is_jwt_set: false } });
    await expect(createHasuraSourceProbe("https://disposable.example.test", "secret", target, badConfig)()).rejects.toThrow();
    const badJson = vi.fn<typeof fetch>(async () => new Response("not json"));
    await expect(createHasuraSourceProbe("https://disposable.example.test", "secret", target, badJson)()).rejects.toThrow(/invalid/);
  });
});
