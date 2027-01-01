// @vitest-environment node
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const db = new PGlite();
const run = "11111111-1111-4111-8111-111111111111";
const event = "22222222-2222-4222-8222-222222222222";
const slot = "33333333-3333-4333-8333-333333333333";
const application = "44444444-4444-4444-8444-444444444444";
const offer = { type: "percentage_ticket_revenue", percentage: 30, basis: "net" };
const session = (user: string) => JSON.stringify({
  "x-hasura-role": "user", "x-hasura-user-id": user, "x-hasura-session-id": `sess_${user}`,
});

describe("controlled invitation provenance", () => {
  beforeAll(async () => {
    for (const migration of [
      "001_accounts_and_profiles", "1796574701235_events_and_performance_slots",
      "1796590000000_applications_and_bookings", "1796600000000_venue_availability_and_bookings",
      "1796610000000_reviews_and_event_history", "1796620000000_ticketing",
      "1796630000000_event_cancellation", "1796650000000_percentage_basis",
      "1796660000000_gig_applications", "1796670000000_private_event_drafts",
      "1796680000000_remove_slot_labels", "1796690000000_location_details",
    ]) await db.exec(await readFile(`hasura/migrations/default/${migration}/up.sql`, "utf8"));
    await db.exec("CREATE ROLE harmonise_test_runtime; CREATE ROLE harmonise_test_operator;");
    for (const migration of [
      "1796640000000_session_provenance", "1796650000000_verified_run_cleanup",
      "1796660000000_orphan_cleanup_repair", "1796670000000_ticket_review_provenance",
      "1796680000000_run_completion_lock", "1796690000000_gig_application_provenance",
      "1796700000000_location_provenance", "1796710000000_location_read_grants",
    ]) await db.exec(await readFile(`hasura/test-only/migrations/${migration}/up.sql`, "utf8"));
    await db.exec(`
      INSERT INTO public.user_accounts (id, email, name, account_type) VALUES
        ('promoter', 'p@example.test', 'Promoter', 'promoter'),
        ('band', 'b@example.test', 'Band', 'band'),
        ('venue', 'v@example.test', 'Venue', 'venue');
      INSERT INTO public.profiles (id, account_type, name, contact_email)
        SELECT id, account_type, name, email FROM public.user_accounts;
      INSERT INTO public.promoter_profiles (profile_id) VALUES ('promoter');
      INSERT INTO public.band_profiles (profile_id) VALUES ('band');
      INSERT INTO public.venue_profiles (profile_id) VALUES ('venue');
    `);
    await db.query("SELECT harmonise_test.create_run($1, now() + interval '1 hour', $2::text[])",
      [run, ["promoter", "band", "venue"]]);
    for (const user of ["promoter", "band", "venue"]) {
      await db.query("SELECT harmonise_test.enrol_session($1, $2, $3, now() + interval '10 minutes')",
        [run, `sess_${user}`, user]);
    }
    await db.query(`SELECT * FROM public.test_publish_event($1, 'Show', 'Live',
      '2035-07-14T19:00:00Z', 'London', 0, 100, $2::jsonb, $3::json)`, [event,
      JSON.stringify([{ id: slot, startTime: "19:30", durationMinutes: 45,
        financialTerms: { type: "fixed_fee", amountPence: 5000 }, status: "available" }]), session("promoter")]);
    await db.query("SELECT * FROM public.test_apply_to_event($1, $2, '', $3::json)",
      [application, event, session("band")]);
    await db.query("SELECT * FROM public.test_invite_to_slot($1, $2, $3::jsonb, $4::json)",
      [application, slot, JSON.stringify(offer), session("promoter")]);
    await db.exec("BEGIN");
    try {
      await db.exec(await readFile("hasura/test-only/migrations/1796720000000_invitation_provenance/up.sql", "utf8"));
      await db.exec(await readFile("hasura/migrations/default/1796770000000_separate_gig_invitations/up.sql", "utf8"));
      await db.exec("COMMIT");
    } catch (error) {
      await db.exec("ROLLBACK");
      throw error;
    }
  }, 30_000);
  afterAll(async () => { await db.close(); });

  it("migrates existing offers with provenance and no application slot", async () => {
    const app = (await db.query("SELECT * FROM public.gig_applications WHERE id = $1", [application])).rows[0];
    expect(app).not.toHaveProperty("slot_id");
    expect((await db.query("SELECT event_id, slot_id, offered_terms FROM public.gig_invitations WHERE id = $1", [application])).rows)
      .toEqual([{ event_id: event, slot_id: slot, offered_terms: offer }]);
    expect((await db.query("SELECT record_type FROM harmonise_test.provenance WHERE run_id = $1 AND record_id = $2 ORDER BY record_type",
      [run, application])).rows).toEqual([{ record_type: "gig_applications" }, { record_type: "gig_invitations" }]);
    expect((await db.query("SELECT * FROM harmonise_test.reconcile_run($1)", [run])).rows).toEqual([]);
    await expect(db.query("DELETE FROM public.gig_invitations WHERE id = $1", [application]))
      .rejects.toThrow("Only verified cleanup");
  });

  it("accepts, cancels and cleans the same slot and fee without weakening run isolation", async () => {
    await db.query("SELECT * FROM public.test_respond_to_invitation($1, 'accept', $2::json)", [application, session("band")]);
    expect((await db.query("SELECT slot_id, financial_terms FROM public.confirmed_bookings WHERE application_id = $1", [application])).rows)
      .toEqual([{ slot_id: slot, financial_terms: offer }]);
    await db.query("SELECT * FROM public.test_cancel_event($1, $2::json)", [event, session("promoter")]);
    expect((await db.query("SELECT * FROM harmonise_test.reconcile_run($1)", [run])).rows).toEqual([]);
    await db.query("SELECT harmonise_test.complete_run($1)", [run]);
    await db.query("SELECT harmonise_test.cleanup_run($1)", [run]);
    expect((await db.query("SELECT * FROM harmonise_test.reconcile_run($1)", [run])).rows).toEqual([]);
    expect((await db.query("SELECT id FROM public.events WHERE id = $1", [event])).rows).toEqual([]);
  });

  it("tracks newly created invitations and denies unowned writes", async () => {
    const next = "55555555-5555-4555-8555-555555555555";
    const event = "66666666-6666-4666-8666-666666666666";
    const slot = "77777777-7777-4777-8777-777777777777";
    const application = "88888888-8888-4888-8888-888888888888";
    await db.query("SELECT harmonise_test.create_run($1, now() + interval '1 hour', $2::text[])",
      [next, ["promoter", "band", "venue"]]);
    for (const user of ["promoter", "band", "venue"]) {
      await db.query("SELECT harmonise_test.enrol_session($1, $2, $3, now() + interval '10 minutes')",
        [next, `sess_next${user}`, user]);
    }
    const nextSession = (user: string) => JSON.stringify({
      "x-hasura-role": "user", "x-hasura-user-id": user, "x-hasura-session-id": `sess_next${user}`,
    });
    await db.query(`SELECT * FROM public.test_publish_event($1, 'Show', 'Live',
      '2035-07-14T19:00:00Z', 'London', 0, 100, $2::jsonb, $3::json)`, [event,
      JSON.stringify([{ id: slot, startTime: "19:30", durationMinutes: 45,
        financialTerms: { type: "fixed_fee", amountPence: 5000 }, status: "available" }]), nextSession("promoter")]);
    await db.query("SELECT * FROM public.test_apply_to_event($1, $2, '', $3::json)",
      [application, event, nextSession("band")]);
    await expect(db.query("SELECT * FROM public.test_invite_to_slot($1, $2, $3::jsonb, $4::json)",
      [application, slot, JSON.stringify(offer), nextSession("band")])).rejects.toThrow("does not belong");
    await db.query("SELECT * FROM public.test_invite_to_slot($1, $2, $3::jsonb, $4::json)",
      [application, slot, JSON.stringify(offer), nextSession("promoter")]);
    const provenance = await db.query("SELECT created_by_session FROM harmonise_test.provenance WHERE run_id = $1 AND record_type = 'gig_invitations'", [next]);
    expect(provenance.rows).toEqual([{ created_by_session: "sess_nextpromoter" }]);
    expect((await db.query("SELECT * FROM harmonise_test.reconcile_run($1)", [next])).rows).toEqual([]);
    const privileges = await db.query(`SELECT
      has_column_privilege('harmonise_test_runtime', 'public.gig_invitations', 'slot_id', 'SELECT') AS read_slot,
      has_table_privilege('harmonise_test_runtime', 'public.gig_invitations', 'INSERT') AS insert_allowed`);
    expect(privileges.rows).toEqual([{ read_slot: true, insert_allowed: false }]);
    for (const tamper of [
      () => db.query("DELETE FROM harmonise_test.provenance WHERE record_type = 'gig_invitations' AND record_id = $1", [application]),
      () => db.query(`UPDATE harmonise_test.provenance SET run_id = $1, created_by_session = 'sess_promoter'
        WHERE record_type = 'gig_invitations' AND record_id = $2`, [run, application]),
    ]) {
      await db.exec("BEGIN");
      try {
        await tamper();
        const issues = await db.query("SELECT * FROM harmonise_test.reconcile_run($1)", [next]);
        expect(issues.rows).toContainEqual({
          issue: "unmarked_or_foreign_child", record_type: "gig_invitations", record_id: application,
        });
        await expect(db.query("SELECT harmonise_test.assert_cancellable($1, $2)", [event, next]))
          .rejects.toThrow("related records lack exact run provenance");
      } finally {
        await db.exec("ROLLBACK");
      }
    }
    await db.query("SELECT harmonise_test.complete_run($1)", [next]);
    await db.query("SELECT harmonise_test.cleanup_run($1)", [next]);
    expect((await db.query("SELECT * FROM harmonise_test.reconcile_run($1)", [next])).rows).toEqual([]);
  });

  it("keeps other pending migrations compatible with the separated invitation model", async () => {
    for (const migration of [
      "1796720000000_require_percentage_basis", "1796730000000_optional_draft_percentage_basis",
      "1796740000000_require_published_slots", "1796750000000_door_split_basis",
      "1796760000000_remove_booking_slot_title",
    ]) await db.exec(await readFile(`hasura/migrations/default/${migration}/up.sql`, "utf8"));
    const definition = await db.query<{ definition: string }>(
      "SELECT pg_get_functiondef('public.respond_to_invitation(uuid,text,json)'::regprocedure) AS definition",
    );
    expect(definition.rows[0].definition).toContain("public.gig_invitations");
    const columns = await db.query(`SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'confirmed_bookings' AND column_name = 'slot_title'`);
    expect(columns.rows).toEqual([]);
    for (const migration of [
      "1796760000000_remove_booking_slot_title", "1796750000000_door_split_basis",
      "1796740000000_require_published_slots", "1796730000000_optional_draft_percentage_basis",
      "1796720000000_require_percentage_basis",
    ]) await db.exec(await readFile(`hasura/migrations/default/${migration}/down.sql`, "utf8"));
    const restored = await db.query<{ definition: string }>(
      "SELECT pg_get_functiondef('public.respond_to_invitation(uuid,text,json)'::regprocedure) AS definition",
    );
    expect(restored.rows[0].definition).toContain("public.gig_invitations");
  });

  it("reuses authenticated sessions only across completed runs within 24 hours", async () => {
    await db.exec(await readFile("hasura/test-only/migrations/1796730000000_reuse_controlled_sessions/up.sql", "utf8"));
    const first = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const second = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    for (const id of [first, second]) {
      await db.query("SELECT harmonise_test.create_run($1, now() + interval '1 hour', $2::text[])",
        [id, ["promoter", "band", "venue"]]);
    }
    await db.query(`UPDATE harmonise_test.sessions SET enrolled_at = now() - interval '23 hours 30 minutes'
      WHERE session_id = 'sess_promoter' AND run_id = $1`, [run]);
    await db.query("SELECT harmonise_test.enrol_session($1, 'sess_promoter', 'promoter', now() + interval '3 hours')", [first]);
    const expiry = await db.query<{ bounded: boolean }>(`SELECT expires_at <= now() + interval '30 minutes' AS bounded
      FROM harmonise_test.sessions WHERE session_id = 'sess_promoter' AND run_id = $1`, [first]);
    expect(expiry.rows).toEqual([{ bounded: true }]);
    await expect(db.query(
      "SELECT harmonise_test.enrol_session($1, 'sess_promoter', 'promoter', now() + interval '1 hour')", [second],
    )).rejects.toThrow("already bound");
    await db.query("SELECT harmonise_test.complete_run($1)", [first]);
    await db.query("SELECT harmonise_test.cleanup_run($1)", [first]);
    await db.query("SELECT harmonise_test.enrol_session($1, 'sess_promoter', 'promoter', now() + interval '5 minutes')", [second]);
    const providerBound = await db.query<{ bounded: boolean }>(`SELECT expires_at <= now() + interval '5 minutes' AS bounded
      FROM harmonise_test.sessions WHERE session_id = 'sess_promoter' AND run_id = $1`, [second]);
    expect(providerBound.rows).toEqual([{ bounded: true }]);
    await db.query("SELECT harmonise_test.complete_run($1)", [second]);
    await db.query("SELECT harmonise_test.cleanup_run($1)", [second]);
    await db.query(`UPDATE harmonise_test.sessions SET enrolled_at = now() - interval '25 hours'
      WHERE session_id = 'sess_promoter' AND run_id = $1`, [run]);
    const third = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    await db.query("SELECT harmonise_test.create_run($1, now() + interval '1 hour', $2::text[])",
      [third, ["promoter", "band", "venue"]]);
    await expect(db.query(
      "SELECT harmonise_test.enrol_session($1, 'sess_promoter', 'promoter', now() + interval '1 hour')", [third],
    )).rejects.toThrow("reuse window has expired");
    await expect(db.query(
      "SELECT harmonise_test.enrol_session($1, 'sess_promoter', 'band', now() + interval '1 hour')", [third],
    )).rejects.toThrow("another run or user");
    await db.query("SELECT harmonise_test.complete_run($1)", [third]);
    await db.query("SELECT harmonise_test.cleanup_run($1)", [third]);
  });
});
