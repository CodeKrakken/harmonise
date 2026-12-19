import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const tableDirectory = "hasura/metadata/databases/default/tables";

async function tableMetadata(name: string): Promise<string> {
  return readFile(`${tableDirectory}/public_${name}.yaml`, "utf8");
}

describe("account and profile Hasura permissions", () => {
  it("keeps account rows private and immutable to the owning user", async () => {
    const metadata = await tableMetadata("user_accounts");

    expect(metadata).not.toContain("role: anonymous");
    expect(metadata).toContain("role: user");
    expect(metadata).toContain("id:\n          _eq: X-Hasura-User-Id");
    expect(metadata).toContain("id: x-hasura-user-id");
    const insertPermissions = metadata.split("insert_permissions:")[1].split("select_permissions:")[0];
    expect(insertPermissions).toMatch(/^\s+- name$/m);
    expect(metadata.split("select_permissions:")[1]).toMatch(/^\s+- name$/m);
    expect(metadata).not.toMatch(/^\s+- username$/m);
    expect(metadata).not.toContain("update_permissions:");
  });

  it("allows anonymous public profile reads but limits edits to the signed-in owner", async () => {
    const metadata = await tableMetadata("profiles");
    const updatePermissions = metadata.split("update_permissions:")[1];

    expect(metadata).toContain("role: anonymous");
    expect(metadata).toContain("contact_email");
    expect(metadata).toContain("reputation_average");
    expect(metadata).toContain("filter: {}");
    expect(updatePermissions).toContain("role: user");
    expect(updatePermissions).toContain("id:\n          _eq: X-Hasura-User-Id");
    expect(updatePermissions).not.toContain("- account_type");
  });

  it.each(["band_profiles", "promoter_profiles", "venue_profiles"])(
    "restricts %s inserts and edits to its owning user",
    async (table) => {
      const metadata = await tableMetadata(table);
      const insertPermissions = metadata.split("insert_permissions:")[1]
        ?.split("select_permissions:")[0] ?? "";
      const updatePermissions = metadata.split("update_permissions:")[1] ?? "";

      expect(insertPermissions).toContain("role: user");
      expect(insertPermissions).toContain("profile_id:\n          _eq: X-Hasura-User-Id");
      expect(insertPermissions).toContain("profile_id: x-hasura-user-id");
      expect(updatePermissions).toContain("role: user");
      expect(updatePermissions).toContain("profile_id:\n          _eq: X-Hasura-User-Id");
      expect(updatePermissions).toContain("check:");
    },
  );
});
