// @vitest-environment node
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const database = new PGlite();

describe("account and role-profile schema", () => {
  beforeAll(async () => {
    await database.exec(await readFile(
      "hasura/migrations/default/001_accounts_and_profiles/up.sql",
      "utf8",
    ));
    await database.exec(`
      INSERT INTO public.user_accounts (id, email, name, account_type)
      VALUES
        ('schema-band', 'band@example.test', 'Schema band', 'band'),
        ('schema-promoter', 'promoter@example.test', 'Schema promoter', 'promoter'),
        ('schema-venue', 'venue@example.test', 'Schema venue', 'venue');
      INSERT INTO public.profiles (id, account_type, name, contact_email)
        SELECT id, account_type, name, email FROM public.user_accounts;
      INSERT INTO public.band_profiles (profile_id, website)
        VALUES ('schema-band', 'https://band.example.test');
      INSERT INTO public.promoter_profiles (profile_id, typical_event_sizes)
        VALUES ('schema-promoter', '50-100');
      INSERT INTO public.venue_profiles (profile_id, capacity, address)
        VALUES ('schema-venue', 120, '1 Test Road');
    `);
  }, 60_000);

  afterAll(async () => {
    await database.close();
  });

  it("stores each role's account, public profile and matching role details", async () => {
    const accounts = await database.query(`
      SELECT account.id, account.account_type, profile.name,
        band.website, promoter.typical_event_sizes, venue.capacity
      FROM public.user_accounts AS account
      JOIN public.profiles AS profile ON profile.id = account.id
      LEFT JOIN public.band_profiles AS band ON band.profile_id = account.id
      LEFT JOIN public.promoter_profiles AS promoter ON promoter.profile_id = account.id
      LEFT JOIN public.venue_profiles AS venue ON venue.profile_id = account.id
      ORDER BY account.id
    `);

    expect(accounts.rows).toEqual([
      {
        id: "schema-band",
        account_type: "band",
        name: "Schema band",
        website: "https://band.example.test",
        typical_event_sizes: null,
        capacity: null,
      },
      {
        id: "schema-promoter",
        account_type: "promoter",
        name: "Schema promoter",
        website: null,
        typical_event_sizes: "50-100",
        capacity: null,
      },
      {
        id: "schema-venue",
        account_type: "venue",
        name: "Schema venue",
        website: null,
        typical_event_sizes: null,
        capacity: 120,
      },
    ]);
  });

  it("rejects role-profile rows that do not match the account's role", async () => {
    await expect(database.query(
      "INSERT INTO public.venue_profiles (profile_id) VALUES ('schema-band')",
    )).rejects.toThrow();
    await expect(database.query(
      "INSERT INTO public.profiles (id, account_type, name, contact_email) VALUES ('schema-band', 'venue', 'Wrong role', 'wrong@example.test')",
    )).rejects.toThrow();
  });

  it("keeps the canonical account name after every active migration on a fresh database", async () => {
    const fresh = new PGlite();
    try {
      const root = "hasura/migrations/default";
      const migrations = (await readdir(root, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
      for (const migration of migrations) {
        if ((await readdir(`${root}/${migration}`)).length === 0) continue;
        await fresh.exec(await readFile(`${root}/${migration}/up.sql`, "utf8"));
      }
      const columns = await fresh.query<{ column_name: string }>(`
        SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'user_accounts'
          AND column_name IN ('name', 'username')
      `);
      expect(columns.rows).toEqual([{ column_name: "name" }]);
      await fresh.query(
        "INSERT INTO public.user_accounts (id, email, name, account_type) VALUES ($1, $2, $3, $4)",
        ["canonical-band", "canonical@example.test", "Canonical band", "band"],
      );
      expect((await fresh.query("SELECT name FROM public.user_accounts WHERE id = $1", ["canonical-band"])).rows)
        .toEqual([{ name: "Canonical band" }]);
    } finally {
      await fresh.close();
    }
  }, 60_000);
});
