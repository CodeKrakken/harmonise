// @vitest-environment node
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const directory = "docs/test-fixtures";
const runId = "0123456789abcdef0123456789abcdef";

function fixtureLedger() {
  const combinations = [
    ["band", "fully_provisioned"],
    ["band", "account_only"],
    ["promoter", "fully_provisioned"],
    ["promoter", "account_only"],
    ["venue", "fully_provisioned"],
    ["venue", "account_only"],
  ];
  return {
    run_id: runId,
    baseline_captured_at: new Date(Date.now() - 60_000).toISOString(),
    baseline_complete: true,
    webhooks_reviewed: true,
    clients_quiesced: true,
    approval_reference: "Offline test only",
    protected_users: [0, 1, 2].map((index) => ({
      clerk_id: `user_baseline${index}`,
      email: `baseline${index}@example.test`,
    })),
    fixtures: combinations.map(([accountType, state], index) => ({
      clerk_id: `user_fixture${index}`,
      email: `hm+clerk_test_${runId}_${accountType[0]}_${state === "fully_provisioned" ? "full" : "account"}@example.com`,
      account_type: accountType,
      state,
    })),
  };
}

describe("disposable fixture SQL safeguards (in-memory PostgreSQL only)", () => {
  let database: PGlite;
  let procedure: string;

  beforeEach(async () => {
    database = new PGlite();
    procedure = await readFile(`${directory}/fixture-procedure.sql`, "utf8");
    await database.exec(await readFile(
      "hasura/migrations/default/001_accounts_and_profiles/up.sql", "utf8",
    ));
    await database.exec(`
      CREATE TABLE public.venue_availability (
        venue_id text PRIMARY KEY REFERENCES public.venue_profiles(profile_id) ON DELETE CASCADE
      );
      CREATE TABLE public.ticket_reservations (attendee_email text NOT NULL);
      CREATE TABLE public.fixture_dependency (
        profile_id text REFERENCES public.profiles(id) ON DELETE CASCADE
      );
      INSERT INTO public.user_accounts (id, email, name, account_type)
        VALUES ('user_baseline0', 'baseline0@example.test', 'Existing band', 'band');
      INSERT INTO public.profiles (id, account_type, name, contact_email)
        VALUES ('user_baseline0', 'band', 'Existing band', 'baseline0@example.test');
      INSERT INTO public.band_profiles (profile_id) VALUES ('user_baseline0');
    `);
  }, 60_000);

  afterEach(async () => {
    await database.close();
  });

  async function seedFixtures(ledger = fixtureLedger()) {
    for (const fixture of ledger.fixtures) {
      const name = `Harmonise fixture ${ledger.run_id} ${fixture.account_type} ${fixture.state}`;
      await database.query(
        "INSERT INTO public.user_accounts (id, email, name, account_type) VALUES ($1, $2, $3, $4)",
        [fixture.clerk_id, fixture.email, name, fixture.account_type],
      );
      if (fixture.state === "fully_provisioned") {
        await database.query(
          "INSERT INTO public.profiles (id, account_type, name, contact_email) VALUES ($1, $2, $3, $4)",
          [fixture.clerk_id, fixture.account_type, name, fixture.email],
        );
        if (fixture.account_type === "band") {
          await database.query("INSERT INTO public.band_profiles (profile_id) VALUES ($1)", [fixture.clerk_id]);
        } else if (fixture.account_type === "promoter") {
          await database.query("INSERT INTO public.promoter_profiles (profile_id) VALUES ($1)", [fixture.clerk_id]);
        } else {
          await database.query("INSERT INTO public.venue_profiles (profile_id) VALUES ($1)", [fixture.clerk_id]);
        }
      }
    }
  }

  async function runPhase(mode: string, ledger = fixtureLedger()) {
    await database.exec(`
      BEGIN ISOLATION LEVEL READ COMMITTED;
      CREATE TEMP TABLE fixture_input (document jsonb NOT NULL, mode text NOT NULL) ON COMMIT DROP;
    `);
    try {
      await database.query(
        "INSERT INTO pg_temp.fixture_input VALUES ($1::jsonb, $2)",
        [JSON.stringify(ledger), mode],
      );
      await database.exec(procedure);
      await database.exec("COMMIT");
    } catch (error) {
      await database.exec("ROLLBACK");
      throw error;
    }
  }

  async function remainingAccounts() {
    return (await database.query<{ id: string }>(
      "SELECT id FROM public.user_accounts ORDER BY id",
    )).rows.map((row) => row.id);
  }

  async function snapshotRows() {
    const tables = [
      "user_accounts", "profiles", "band_profiles", "promoter_profiles", "venue_profiles",
      "venue_availability", "ticket_reservations", "fixture_dependency",
    ];
    const snapshots = [];
    for (const table of tables) {
      const { rows } = await database.query(
        `SELECT to_jsonb(t) AS row FROM public.${table} t ORDER BY to_jsonb(t)::text`,
      );
      snapshots.push([table, rows]);
    }
    return Object.fromEntries(snapshots);
  }

  it("preflights, deletes precisely six fixtures and independently verifies absence", async () => {
    const ledger = fixtureLedger();
    ledger.approval_reference = "Quoted JSON stays data: '); DELETE FROM public.user_accounts; --";
    await runPhase("preflight", ledger);
    await seedFixtures(ledger);
    await runPhase("cleanup", ledger);
    await runPhase("verify", ledger);
    expect(await remainingAccounts()).toEqual(["user_baseline0"]);
    expect((await database.query("SELECT id FROM public.profiles")).rows)
      .toEqual([{ id: "user_baseline0" }]);
    expect((await database.query("SELECT profile_id FROM public.band_profiles")).rows)
      .toEqual([{ profile_id: "user_baseline0" }]);
  });

  it.each(["id", "email"])("rejects protected-user %s collisions without deleting accounts", async (field) => {
    const ledger = fixtureLedger();
    await seedFixtures(ledger);
    if (field === "id") ledger.protected_users[0].clerk_id = ledger.fixtures[0].clerk_id;
    else ledger.protected_users[0].email = ledger.fixtures[0].email.toUpperCase();
    await expect(runPhase("cleanup", ledger)).rejects.toThrow("overlaps protected users");
    expect(await remainingAccounts()).toHaveLength(7);
  });

  it.each(["foreign key", "reservation email", "availability"])(
    "aborts on a %s dependency, retaining all fixture rows",
    async (dependency) => {
      const ledger = fixtureLedger();
      await seedFixtures(ledger);
      if (dependency === "foreign key") {
        await database.query("INSERT INTO public.fixture_dependency VALUES ($1)", [ledger.fixtures[0].clerk_id]);
      } else if (dependency === "reservation email") {
        await database.query("INSERT INTO public.ticket_reservations VALUES ($1)", [ledger.fixtures[1].email.toUpperCase()]);
      } else {
        await database.query("INSERT INTO public.venue_availability VALUES ($1)", [ledger.fixtures[4].clerk_id]);
      }
      await expect(runPhase("cleanup", ledger)).rejects.toThrow(/dependency exists/);
      expect(await remainingAccounts()).toHaveLength(7);
      expect((await database.query("SELECT id FROM public.profiles")).rows).toHaveLength(4);
    },
  );

  it.each(["enabled", "forced", "enabled and forced"])(
    "rejects an RLS-%s cascading child before deleting any rows",
    async (configuration) => {
      const ledger = fixtureLedger();
      await seedFixtures(ledger);
      await database.query(
        "INSERT INTO public.fixture_dependency (profile_id) VALUES ($1), ($2)",
        [ledger.fixtures[0].clerk_id, "user_baseline0"],
      );
      if (configuration !== "forced") {
        await database.exec("ALTER TABLE public.fixture_dependency ENABLE ROW LEVEL SECURITY");
      }
      if (configuration !== "enabled") {
        await database.exec("ALTER TABLE public.fixture_dependency FORCE ROW LEVEL SECURITY");
      }
      const before = await snapshotRows();
      await expect(runPhase("cleanup", ledger)).rejects.toThrow(
        "RLS enabled or forced on incoming-FK child public.fixture_dependency",
      );
      expect(await snapshotRows()).toEqual(before);
    },
  );

  it("restores every original row when a constraint fails after band deletion", async () => {
    const ledger = fixtureLedger();
    await seedFixtures(ledger);
    await database.exec(`
      ALTER TABLE public.profiles ADD COLUMN rollback_promoter_id text
        REFERENCES public.promoter_profiles(profile_id) ON DELETE SET NULL;
      CREATE FUNCTION public.fail_after_band_deletion() RETURNS boolean
      LANGUAGE plpgsql AS $failure$
      BEGIN
        IF NOT EXISTS (
          SELECT FROM public.band_profiles WHERE profile_id = 'user_fixture0'
        ) THEN
          RAISE EXCEPTION 'Injected failure after fixture band deletion';
        END IF;
        RETURN true;
      END
      $failure$;
      ALTER TABLE public.profiles ADD CONSTRAINT rollback_after_band_deletion
        CHECK (rollback_promoter_id IS NOT NULL OR public.fail_after_band_deletion());
    `);
    await database.query(
      "UPDATE public.profiles SET rollback_promoter_id = $1 WHERE id = $2",
      [ledger.fixtures[2].clerk_id, ledger.fixtures[0].clerk_id],
    );
    const before = await snapshotRows();
    await expect(runPhase("cleanup", ledger)).rejects.toThrow(
      "Injected failure after fixture band deletion",
    );
    expect(await snapshotRows()).toEqual(before);
  });

  it("names an RLS-enabled child even when it is also a scoped table", async () => {
    const ledger = fixtureLedger();
    await seedFixtures(ledger);
    await database.exec("ALTER TABLE public.venue_availability ENABLE ROW LEVEL SECURITY");
    const before = await snapshotRows();
    await expect(runPhase("cleanup", ledger)).rejects.toThrow(
      "RLS enabled or forced on incoming-FK child public.venue_availability",
    );
    expect(await snapshotRows()).toEqual(before);
  });

  it("rejects an account-only fixture that has acquired a profile", async () => {
    const ledger = fixtureLedger();
    await seedFixtures(ledger);
    const fixture = ledger.fixtures[1];
    await database.query(
      "INSERT INTO public.profiles (id, account_type, name, contact_email) VALUES ($1, 'band', 'Unexpected', $2)",
      [fixture.clerk_id, fixture.email],
    );
    await expect(runPhase("cleanup", ledger)).rejects.toThrow("unexpected profile footprint");
    expect(await remainingAccounts()).toHaveLength(7);
  });

  it("rejects an email reused by an unrelated profile", async () => {
    const ledger = fixtureLedger();
    await seedFixtures(ledger);
    await database.query(
      "UPDATE public.profiles SET contact_email = $1 WHERE id = 'user_baseline0'",
      [ledger.fixtures[0].email.toUpperCase()],
    );
    await expect(runPhase("cleanup", ledger)).rejects.toThrow("different account or profile");
    expect(await remainingAccounts()).toHaveLength(7);
  });

  it("rejects incomplete templates and duplicate fixture IDs", async () => {
    const ledger = fixtureLedger();
    ledger.fixtures[1].clerk_id = ledger.fixtures[0].clerk_id;
    await expect(runPhase("cleanup", ledger)).rejects.toThrow("duplicate IDs");
    const template: unknown = JSON.parse(await readFile(`${directory}/ledger.example.json`, "utf8"));
    await database.exec("BEGIN; CREATE TEMP TABLE fixture_input(document jsonb, mode text) ON COMMIT DROP;");
    await database.query("INSERT INTO pg_temp.fixture_input VALUES ($1::jsonb, 'cleanup')", [JSON.stringify(template)]);
    await expect(database.exec(procedure)).rejects.toThrow("incomplete ledger");
    await database.exec("ROLLBACK");
    expect(await remainingAccounts()).toEqual(["user_baseline0"]);
  });

  it("refuses an unverifiable non-Neon target before importing a ledger", async () => {
    await expect(database.exec(await readFile(`${directory}/assert-target.sql`, "utf8")))
      .rejects.toThrow("wrong or unverifiable test target");
    expect(await remainingAccounts()).toEqual(["user_baseline0"]);
  });
});
