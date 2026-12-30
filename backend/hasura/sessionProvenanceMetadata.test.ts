// @vitest-environment node
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("test-only authentication metadata", () => {
  it("maps signed Clerk session and user claims without identity defaults", async () => {
    const config: unknown = JSON.parse(await readFile("hasura/test-only/jwt-config.json", "utf8"));
    expect(config).toEqual({
      jwk_url: "https://mighty-sparrow-6930.clerk.accounts.dev/.well-known/jwks.json",
      issuer: "https://mighty-sparrow-6930.clerk.accounts.dev",
      claims_map: {
        "x-hasura-allowed-roles": { path: "$['https://hasura.io/jwt/claims']['x-hasura-allowed-roles']" },
        "x-hasura-default-role": { path: "$['https://hasura.io/jwt/claims']['x-hasura-default-role']" },
        "x-hasura-user-id": { path: "$['https://hasura.io/jwt/claims']['x-hasura-user-id']" },
        "x-hasura-session-id": { path: "$.sid", default: "" },
      },
    });
  });

  it("exposes each test mutation only to the user role with a hidden session argument", async () => {
    const metadata = await readFile("hasura/test-only/metadata/functions.yaml", "utf8");
    const migrations = await Promise.all([
      "hasura/test-only/migrations/1796640000000_session_provenance/up.sql",
      "hasura/test-only/migrations/1796670000000_ticket_review_provenance/up.sql",
      "hasura/test-only/migrations/1796690000000_gig_application_provenance/up.sql",
      "hasura/test-only/migrations/1796700000000_location_provenance/up.sql",
    ].map((path) => readFile(path, "utf8")));
    const names = migrations.flatMap((migration) =>
      Array.from(migration.matchAll(/CREATE FUNCTION public\.(test_[a-z_]+)\(/g), (match) => match[1]));
    const entries = metadata.trim().split("\n- function:");
    expect(entries).toHaveLength(names.length);
    expect(entries.map((entry) => entry.match(/name: (test_[a-z_]+)/)?.[1]).sort())
      .toEqual([...names].sort());
    for (const entry of entries) {
      expect(entry).toContain("exposed_as: mutation, session_argument: hasura_session");
      expect(entry).toMatch(/permissions:\s+- role: user\s*$/);
    }
  });
});
