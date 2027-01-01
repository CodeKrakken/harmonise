// @vitest-environment node
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("draft application and invitation visibility", () => {
  it("excludes draft gigs from application reads", async () => {
    const metadata = await readFile(
      "hasura/metadata/databases/default/tables/public_gig_applications.yaml",
      "utf8",
    );

    expect(metadata).toMatch(
      /filter:\s*_and:\s*- event:\s*status:\s*_neq: draft/,
    );
    expect(metadata).toMatch(/- _or:\s*- band_id:/);
    expect(metadata).toContain("promoter_id:");
  });

  it("excludes draft gigs from invitation reads", async () => {
    const metadata = await readFile(
      "hasura/metadata/databases/default/tables/public_gig_invitations.yaml",
      "utf8",
    );

    expect(metadata).toMatch(
      /filter:\s*_and:\s*- application:\s*event:\s*status:\s*_neq: draft/,
    );
    expect(metadata).toMatch(/- _or:\s*- application:/);
    expect(metadata).toContain("promoter_id:");
  });
});