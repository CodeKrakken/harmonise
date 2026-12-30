// @vitest-environment node
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const db = new PGlite();
const run = "11111111-1111-4111-8111-111111111111";
const otherRun = "22222222-2222-4222-8222-222222222222";
const event = "33333333-3333-4333-8333-333333333333";
const slot = "44444444-4444-4444-8444-444444444444";
const application = "55555555-5555-4555-8555-555555555555";
const venueRequest = "66666666-6666-4666-8666-666666666666";
const baselineEvent = "77777777-7777-4777-8777-777777777777";
let legacyBaselineCaptured: unknown;

function session(user: string, id = user) {
  return JSON.stringify({
    "x-hasura-role": "user",
    "x-hasura-user-id": user,
    "x-hasura-session-id": `sess_${id}`,
  });
}

async function publish(eventId = event, slotId = slot, sessionId = "promoter") {
  await db.query(`SELECT * FROM public.test_publish_event(
    $1, 'Show', 'Live', '2035-07-14T19:00:00Z', 'London', 0, 100, $2::jsonb, $3::json
  )`, [eventId, JSON.stringify([{
    id: slotId, title: "Slot", genre: "Jazz", startTime: "19:30",
    durationMinutes: 45, financialTerms: { type: "no_guarantee" }, status: "available",
  }]), session("promoter", sessionId)]);
}

describe("test-only session provenance migration", () => {
  beforeAll(async () => {
    for (const migration of [
      "001_accounts_and_profiles",
      "1796574701235_events_and_performance_slots",
      "1796590000000_applications_and_bookings",
      "1796600000000_venue_availability_and_bookings",
      "1796610000000_reviews_and_event_history",
      "1796620000000_ticketing",
      "1796630000000_event_cancellation",
    ]) {
      await db.exec("BEGIN");
      await db.exec(await readFile(`hasura/migrations/default/${migration}/up.sql`, "utf8"));
      await db.exec("COMMIT");
    }
    await db.exec("CREATE ROLE harmonise_test_runtime; CREATE ROLE harmonise_test_operator; CREATE ROLE test_untrusted");
    await db.exec(await readFile("hasura/test-only/migrations/1796640000000_session_provenance/up.sql", "utf8"));
    await db.query("INSERT INTO harmonise_test.runs(id, expires_at) VALUES ($1, now())", [run]);
    await db.exec(await readFile("hasura/test-only/migrations/1796650000000_verified_run_cleanup/up.sql", "utf8"));
    await db.exec(await readFile("hasura/test-only/migrations/1796660000000_orphan_cleanup_repair/up.sql", "utf8"));
    await db.exec(await readFile("hasura/test-only/migrations/1796670000000_ticket_review_provenance/up.sql", "utf8"));
    await db.exec(await readFile("hasura/test-only/migrations/1796680000000_run_completion_lock/up.sql", "utf8"));
    legacyBaselineCaptured = (await db.query<{ baseline_captured: boolean }>(
      "SELECT baseline_captured FROM harmonise_test.runs WHERE id = $1", [run],
    )).rows[0]?.baseline_captured;
  }, 30_000);

  beforeEach(async () => {
    await db.exec(`
      TRUNCATE harmonise_test.mutation_history, harmonise_test.provenance,
        harmonise_test.sessions, harmonise_test.approved_accounts, harmonise_test.runs,
        public.user_accounts CASCADE;
      INSERT INTO public.user_accounts (id, email, name, account_type) VALUES
        ('promoter', 'p@example.test', 'Promoter', 'promoter'),
        ('band', 'b@example.test', 'Band', 'band'),
        ('venue', 'v@example.test', 'Venue', 'venue');
      INSERT INTO public.profiles (id, account_type, name, contact_email)
        SELECT id, account_type, name, email FROM public.user_accounts;
      INSERT INTO public.promoter_profiles (profile_id) VALUES ('promoter');
      INSERT INTO public.band_profiles (profile_id) VALUES ('band');
      INSERT INTO public.venue_profiles (profile_id) VALUES ('venue');
      INSERT INTO public.events
        (id, promoter_id, title, description, starts_at, location, ticket_price_pence, capacity, status)
        VALUES ('${baselineEvent}', 'promoter', 'Baseline', 'Live',
          '2035-07-14T19:00:00Z', 'London', 0, 100, 'open');
    `);
    await db.query("SELECT harmonise_test.create_run($1, now() + interval '1 hour', $2::text[])",
      [run, ["promoter", "band", "venue"]]);
    for (const user of ["promoter", "band", "venue"]) {
      await db.query("SELECT harmonise_test.enrol_session($1, $2, $3, now() + interval '10 minutes')",
        [run, `sess_${user}`, user]);
    }
  });

  afterAll(async () => { await db.close(); });

  it("limits enrollment, private tables and test operations to their intended database roles", async () => {
    const privileges = await db.query(`
      SELECT
        has_function_privilege('harmonise_test_operator',
          'harmonise_test.enrol_session(uuid,text,text,timestamp with time zone)', 'EXECUTE') AS operator_enrol,
        has_function_privilege('harmonise_test_runtime',
          'harmonise_test.enrol_session(uuid,text,text,timestamp with time zone)', 'EXECUTE') AS runtime_enrol,
        has_function_privilege('test_untrusted',
          'harmonise_test.enrol_session(uuid,text,text,timestamp with time zone)', 'EXECUTE') AS public_enrol,
        has_function_privilege('harmonise_test_operator',
          'harmonise_test.cleanup_run(uuid)', 'EXECUTE') AS operator_cleanup,
        has_function_privilege('harmonise_test_runtime',
          'harmonise_test.cleanup_run(uuid)', 'EXECUTE') AS runtime_cleanup,
        has_function_privilege('test_untrusted',
          'harmonise_test.cleanup_run(uuid)', 'EXECUTE') AS public_cleanup,
        has_function_privilege('harmonise_test_operator',
          'harmonise_test.capture_run_baseline()', 'EXECUTE') AS operator_baseline_trigger,
        has_table_privilege('harmonise_test_runtime', 'harmonise_test.sessions', 'SELECT') AS read_sessions,
        has_table_privilege('harmonise_test_operator', 'harmonise_test.provenance', 'INSERT') AS write_provenance,
        has_function_privilege('harmonise_test_runtime',
          'public.test_cancel_event(uuid,json)', 'EXECUTE') AS runtime_cancel,
        has_function_privilege('test_untrusted',
          'public.test_cancel_event(uuid,json)', 'EXECUTE') AS public_cancel
    `);
    expect(privileges.rows).toEqual([{
      operator_enrol: true, runtime_enrol: false, public_enrol: false,
      operator_cleanup: true, runtime_cleanup: false, public_cleanup: false, read_sessions: false,
      operator_baseline_trigger: false,
      write_provenance: false, runtime_cancel: true, public_cancel: false,
    }]);
    await db.exec("SET ROLE harmonise_test_runtime");
    try {
      await expect(db.query(
        "SELECT harmonise_test.enrol_session($1, 'sess_forged', 'band', now() + interval '1 minute')", [run],
      )).rejects.toThrow(/permission denied/i);
      await expect(db.query("SELECT * FROM harmonise_test.sessions")).rejects.toThrow(/permission denied/i);
    } finally {
      await db.exec("RESET ROLE");
    }
    await db.exec("SET ROLE harmonise_test_operator");
    try {
      const status = await db.query("SELECT user_id FROM harmonise_test.enrollment_status($1, 'sess_band')", [run]);
      expect(status.rows).toEqual([{ user_id: "band" }]);
      await expect(db.query("SELECT * FROM harmonise_test.sessions")).rejects.toThrow(/permission denied/i);
    } finally {
      await db.exec("RESET ROLE");
    }
  });

  it("rejects duplicate, foreign, expired and mismatched session bindings", async () => {
    await db.query("SELECT harmonise_test.create_run($1, now() + interval '1 hour', $2::text[])",
      [otherRun, ["promoter", "band", "venue"]]);
    await expect(db.query(
      "SELECT harmonise_test.enrol_session($1, 'sess_band', 'band', now() + interval '1 hour')", [otherRun],
    )).rejects.toThrow();
    await expect(db.query(
      "SELECT harmonise_test.enrol_session($1, 'sess_foreign', 'other', now() + interval '1 hour')", [run],
    )).rejects.toThrow();
    await expect(db.query(
      "SELECT harmonise_test.enrol_session($1, 'sess_expired', 'band', now() - interval '1 second')", [run],
    )).rejects.toThrow();
    await expect(db.query("SELECT * FROM public.test_cancel_event($1, $2::json)",
      [event, session("promoter", "band")])).rejects.toThrow("not enrolled");
  });

  it("rejects cross-run, missing and expired sessions, even with a forged run claim", async () => {
    await publish();
    await db.query("SELECT harmonise_test.create_run($1, now() + interval '1 hour', $2::text[])",
      [otherRun, ["promoter", "band", "venue"]]);
    await db.query("SELECT harmonise_test.enrol_session($1, 'sess_other', 'promoter', now() + interval '1 hour')",
      [otherRun]);
    const forged = JSON.stringify({
      "x-hasura-role": "user", "x-hasura-user-id": "promoter",
      "x-hasura-session-id": "sess_other", "x-hasura-run-id": run,
    });
    await expect(db.query("SELECT * FROM public.test_cancel_event($1, $2::json)", [event, forged]))
      .rejects.toThrow("lack exact run provenance");
    await expect(db.query("SELECT * FROM public.test_cancel_event($1, $2::json)", [event,
      JSON.stringify({ "x-hasura-role": "user", "x-hasura-user-id": "promoter", "x-hasura-run-id": run }),
    ])).rejects.toThrow("not enrolled");
    await db.exec("UPDATE harmonise_test.sessions SET expires_at = now() - interval '1 second' WHERE session_id = 'sess_promoter'");
    await expect(db.query("SELECT * FROM public.test_cancel_event($1, $2::json)", [event, session("promoter")]))
      .rejects.toThrow("not enrolled");
    expect((await db.query("SELECT status FROM public.events WHERE id = $1", [event])).rows)
      .toEqual([{ status: "open" }]);
  });

  it("records indirect bookings and cancellation in the originating run", async () => {
    await publish();
    await db.query("SELECT * FROM public.test_apply_to_slot($1, $2, '', $3::json)",
      [application, slot, session("band")]);
    await db.query("SELECT * FROM public.test_invite_application($1, $2::json)",
      [application, session("promoter")]);
    await db.query("SELECT * FROM public.test_respond_to_invitation($1, 'accept', $2::json)",
      [application, session("band")]);
    await db.query("SELECT * FROM public.test_request_venue($1, $2, 'venue', $3::json)",
      [venueRequest, event, session("promoter")]);
    await db.query("SELECT * FROM public.test_cancel_event($1, $2::json)", [event, session("promoter")]);
    const records = await db.query<{ record_type: string; run_id: string }>(
      "SELECT record_type, run_id FROM harmonise_test.provenance ORDER BY record_type",
    );
    expect(records.rows).toEqual([
      "confirmed_bookings", "events", "gig_applications", "performance_slots", "venue_booking_requests",
    ].map((record_type) => ({ record_type, run_id: run })));
    expect((await db.query("SELECT status FROM public.confirmed_bookings")).rows)
      .toEqual([{ status: "cancelled" }]);
    expect((await db.query("SELECT status FROM public.events WHERE id = $1", [event])).rows)
      .toEqual([{ status: "cancelled" }]);
    const returned = await db.query(
      "SELECT record_type, record_id, event_id FROM harmonise_test.run_records($1) ORDER BY record_type",
      [run],
    );
    expect(returned.rows).toHaveLength(5);
    const history = await db.query<{ record_type: string; operation: string }>(
      "SELECT record_type, operation FROM harmonise_test.run_history($1)", [run],
    );
    expect(history.rows).toContainEqual({ record_type: "confirmed_bookings", operation: "INSERT" });
    expect(history.rows).toContainEqual({ record_type: "confirmed_bookings", operation: "UPDATE" });
  });

  it("rejects unmarked related records atomically and protects marked records from ordinary functions", async () => {
    await publish();
    await expect(db.query("SELECT * FROM public.cancel_event($1, $2::json)",
      [event, session("promoter")])).rejects.toThrow("Protected test records");
    await db.query("SELECT * FROM public.test_apply_to_slot($1, $2, '', $3::json)",
      [application, slot, session("band")]);
    await db.query("DELETE FROM harmonise_test.provenance WHERE record_type = 'gig_applications' AND record_id = $1",
      [application]);
    await expect(db.query("SELECT * FROM public.test_cancel_event($1, $2::json)",
      [event, session("promoter")])).rejects.toThrow("lack exact run provenance");
    expect((await db.query("SELECT status FROM public.events WHERE id = $1", [event])).rows)
      .toEqual([{ status: "open" }]);
    expect((await db.query("SELECT status FROM public.gig_applications WHERE id = $1", [application])).rows)
      .toEqual([{ status: "pending" }]);
  });

  it.each(["confirmed_bookings", "venue_booking_requests"])(
    "refuses cancellation with an unmarked %s without changing any status",
    async (recordType) => {
      await publish();
      await db.query("SELECT * FROM public.test_apply_to_slot($1, $2, '', $3::json)",
        [application, slot, session("band")]);
      await db.query("SELECT * FROM public.test_invite_application($1, $2::json)",
        [application, session("promoter")]);
      await db.query("SELECT * FROM public.test_respond_to_invitation($1, 'accept', $2::json)",
        [application, session("band")]);
      await db.query("SELECT * FROM public.test_request_venue($1, $2, 'venue', $3::json)",
        [venueRequest, event, session("promoter")]);
      await db.query("DELETE FROM harmonise_test.provenance WHERE record_type = $1", [recordType]);
      await expect(db.query("SELECT * FROM public.test_cancel_event($1, $2::json)",
        [event, session("promoter")])).rejects.toThrow("lack exact run provenance");
      expect((await db.query("SELECT status FROM public.events WHERE id = $1", [event])).rows)
        .toEqual([{ status: "open" }]);
      expect((await db.query("SELECT status FROM public.gig_applications WHERE id = $1", [application])).rows)
        .toEqual([{ status: "accepted" }]);
      expect((await db.query("SELECT status FROM public.confirmed_bookings")).rows)
        .toEqual([{ status: "confirmed" }]);
      expect((await db.query("SELECT status FROM public.venue_booking_requests WHERE id = $1", [venueRequest])).rows)
        .toEqual([{ status: "pending" }]);
    },
  );

  it("refuses cancellation when provenance points to a missing related record", async () => {
    await publish();
    await db.exec(`ALTER TABLE public.performance_slots DISABLE TRIGGER test_provenance_slots;
      ALTER TABLE public.performance_slots DISABLE TRIGGER test_provenance_cleanup_slots`);
    try {
      await db.query("DELETE FROM public.performance_slots WHERE id = $1", [slot]);
    } finally {
      await db.exec(`ALTER TABLE public.performance_slots ENABLE TRIGGER test_provenance_slots;
        ALTER TABLE public.performance_slots ENABLE TRIGGER test_provenance_cleanup_slots`);
    }
    await expect(db.query("SELECT * FROM public.test_cancel_event($1, $2::json)", [event, session("promoter")]))
      .rejects.toThrow("lack exact run provenance");
    expect((await db.query("SELECT status FROM public.events WHERE id = $1", [event])).rows)
      .toEqual([{ status: "open" }]);
  });

  it("cannot adopt pre-existing venue availability but can update a run-created row", async () => {
    await db.query("SELECT * FROM public.save_venue_availability(true, '{}'::date[], $1::json)", [session("venue")]);
    await expect(db.query("SELECT * FROM public.test_save_venue_availability(false, '{}'::date[], $1::json)",
      [session("venue")])).rejects.toThrow("Existing availability");
    await db.exec("DELETE FROM public.venue_availability");
    await db.query("SELECT * FROM public.test_save_venue_availability(true, '{}'::date[], $1::json)", [session("venue")]);
    await db.query("SELECT * FROM public.test_save_venue_availability(false, '{}'::date[], $1::json)", [session("venue")]);
    expect((await db.query("SELECT calendar_enabled FROM public.venue_availability")).rows)
      .toEqual([{ calendar_enabled: false }]);
  });

  it("cleans orphan venue availability provenance without a public row", async () => {
    await db.query(`
      INSERT INTO harmonise_test.provenance
        (record_type, record_id, event_id, run_id, created_by_session)
      VALUES ('venue_availability', 'venue', NULL, $1, 'sess_venue')
    `, [run]);
    await db.query("SELECT harmonise_test.complete_run($1)", [run]);
    await db.exec("SET ROLE harmonise_test_operator");
    try {
      await db.query("SELECT harmonise_test.cleanup_run($1)", [run]);
    } finally {
      await db.exec("RESET ROLE");
    }
    expect((await db.query(
      "SELECT deleted_at IS NOT NULL AS deleted FROM harmonise_test.provenance WHERE record_type = 'venue_availability'",
    )).rows).toEqual([{ deleted: true }]);
  });

  it("allows a later run to reuse a venue availability ID after provenance is deleted", async () => {
    await db.query(`
      INSERT INTO harmonise_test.provenance
        (record_type, record_id, event_id, run_id, created_by_session, deleted_at)
      VALUES ('venue_availability', 'venue', NULL, $1, 'sess_venue', now())
    `, [run]);
    await db.exec("DELETE FROM public.venue_availability");
    await db.query("SELECT * FROM public.test_save_venue_availability(true, '{}'::date[], $1::json)",
      [session("venue")]);
    expect((await db.query("SELECT venue_id FROM public.venue_availability")).rows)
      .toEqual([{ venue_id: "venue" }]);
  });

  it("leaves ordinary unmarked event cancellation available", async () => {
    await db.query(`INSERT INTO public.events
      (id, promoter_id, title, description, starts_at, location, ticket_price_pence, capacity, status)
      VALUES ($1, 'promoter', 'Ordinary', 'Live', '2035-07-14T19:00:00Z', 'London', 0, 100, 'open')`, [event]);
    await db.query("SELECT * FROM public.cancel_event($1, $2::json)", [event, session("promoter")]);
    expect((await db.query("SELECT status FROM public.events WHERE id = $1", [event])).rows)
      .toEqual([{ status: "cancelled" }]);
  });

  it("preserves ordinary event cascades without allowing run-owned deletion", async () => {
    await db.query(`INSERT INTO public.events
      (id, promoter_id, title, description, starts_at, location, ticket_price_pence, capacity, status)
      VALUES ($1, 'promoter', 'Ordinary', 'Live', '2035-07-14T19:00:00Z', 'London', 0, 100, 'open')`, [event]);
    await db.query(`INSERT INTO public.performance_slots
      (id, event_id, title, genre, start_time, duration_minutes, financial_terms, status)
      VALUES ($1, $2, 'Slot', 'Jazz', '19:30', 45, '{"type":"no_guarantee"}', 'available')`, [slot, event]);
    await db.query("DELETE FROM public.events WHERE id = $1", [event]);
    expect((await db.query("SELECT id FROM public.performance_slots WHERE id = $1", [slot])).rows).toEqual([]);
    await publish();
    await expect(db.query("DELETE FROM public.events WHERE id = $1", [event]))
      .rejects.toThrow(/Protected test records|Only verified cleanup/);
  });

  it("reconciles and cleans a run-owned ticket and reservation without touching existing events", async () => {
    const ticket = "88888888-8888-4888-8888-888888888888";
    const reservation = "99999999-9999-4999-8999-999999999999";
    await publish();
    await db.query("SELECT * FROM public.test_create_ticket_type($1, $2, 'Ticket', 1200, 5, '', $3::json)",
      [ticket, event, session("promoter")]);
    await db.query("SELECT * FROM public.test_reserve_tickets($1, $2, 2, 'Guest', 'guest@example.test', $3::json)",
      [reservation, ticket, session("band")]);
    await db.query("SELECT * FROM public.test_reserve_tickets($1, $2, 2, 'Guest', 'guest@example.test', $3::json)",
      [reservation, ticket, session("band")]);
    expect((await db.query("SELECT * FROM harmonise_test.reconcile_run($1)", [run])).rows).toEqual([]);
    await db.query("SELECT harmonise_test.complete_run($1)", [run]);
    await db.query("SELECT harmonise_test.cleanup_run($1)", [run]);
    expect((await db.query("SELECT id FROM public.ticket_types WHERE id = $1", [ticket])).rows).toEqual([]);
    expect((await db.query("SELECT id FROM public.ticket_reservations WHERE id = $1", [reservation])).rows).toEqual([]);
    expect((await db.query("SELECT id FROM public.events WHERE id = $1", [baselineEvent])).rows).toHaveLength(1);
    expect((await db.query("SELECT * FROM harmonise_test.reconcile_run($1)", [run])).rows).toEqual([]);
  });

  it("refuses unmarked ticket children and denies test wrappers to untrusted roles", async () => {
    const ticket = "88888888-8888-4888-8888-888888888888";
    await publish();
    await db.query("SELECT * FROM public.test_create_ticket_type($1, $2, 'Ticket', 1200, 5, '', $3::json)",
      [ticket, event, session("promoter")]);
    const privileges = await db.query(`
      SELECT has_function_privilege('test_untrusted',
        'public.test_create_ticket_type(uuid,uuid,text,integer,integer,text,json)', 'EXECUTE') AS untrusted,
        has_function_privilege('harmonise_test_runtime',
        'public.test_create_ticket_type(uuid,uuid,text,integer,integer,text,json)', 'EXECUTE') AS runtime
    `);
    expect(privileges.rows).toEqual([{ untrusted: false, runtime: true }]);
    await expect(db.query("DELETE FROM public.ticket_types WHERE id = $1", [ticket]))
      .rejects.toThrow();
    await db.query("DELETE FROM harmonise_test.provenance WHERE record_type = 'ticket_types' AND record_id = $1", [ticket]);
    expect((await db.query("SELECT issue FROM harmonise_test.reconcile_run($1)", [run])).rows)
      .toContainEqual({ issue: "unmarked_dependent_record" });
    await db.query("SELECT harmonise_test.complete_run($1)", [run]);
    await expect(db.query("SELECT harmonise_test.cleanup_run($1)", [run])).rejects.toThrow("Run reconciliation failed");
    expect((await db.query("SELECT id FROM public.events WHERE id = $1", [event])).rows).toHaveLength(1);
  });

  it("reconciles and cleans reciprocal run-owned reviews after a completed booking", async () => {
    await db.query(`SELECT * FROM public.test_publish_event(
      $1, 'Past show', 'Live', '2001-01-01T19:00:00Z', 'London', 0, 100, $2::jsonb, $3::json
    )`, [event, JSON.stringify([{
      id: slot, title: "Slot", genre: "Jazz", startTime: "19:30",
      durationMinutes: 45, financialTerms: { type: "no_guarantee" }, status: "available",
    }]), session("promoter")]);
    await db.query("SELECT * FROM public.test_apply_to_slot($1, $2, '', $3::json)",
      [application, slot, session("band")]);
    await db.query("SELECT * FROM public.test_invite_application($1, $2::json)", [application, session("promoter")]);
    await db.query("SELECT * FROM public.test_respond_to_invitation($1, 'accept', $2::json)",
      [application, session("band")]);
    await db.query("SELECT * FROM public.test_request_venue($1, $2, 'venue', $3::json)",
      [venueRequest, event, session("promoter")]);
    await db.query("SELECT * FROM public.test_respond_to_venue_request($1, 'accept', $2::json)",
      [venueRequest, session("venue")]);
    const booking = (await db.query<{ id: string }>("SELECT id FROM public.confirmed_bookings WHERE event_id = $1", [event])).rows[0].id;
    await expect(db.query(
      "SELECT * FROM public.test_submit_review($1, 'promoter', 5, 5, 5, 5, 5, 5, 'Good', $2::json)",
      [booking, session("band")],
    )).rejects.toThrow("completed");
    await db.query("SELECT * FROM public.test_complete_event($1, $2::json)", [event, session("promoter")]);
    await db.query("SELECT * FROM public.test_submit_review($1, 'promoter', 5, 5, 5, 5, 5, 5, 'Good', $2::json)",
      [booking, session("band")]);
    await db.query("SELECT * FROM public.test_submit_venue_review($1, 'venue', 4, 4, 4, 4, 4, 4, 'Good', $2::json)",
      [event, session("promoter")]);
    expect((await db.query("SELECT * FROM harmonise_test.reconcile_run($1)", [run])).rows).toEqual([]);
    await db.query("SELECT harmonise_test.complete_run($1)", [run]);
    await db.query("SELECT harmonise_test.cleanup_run($1)", [run]);
    expect((await db.query("SELECT id FROM public.reviews WHERE event_id = $1", [event])).rows).toEqual([]);
    expect((await db.query("SELECT * FROM harmonise_test.reconcile_run($1)", [run])).rows).toEqual([]);
    expect((await db.query("SELECT id FROM public.events WHERE id = $1", [baselineEvent])).rows).toHaveLength(1);
  });

  it("reconciles provenance and removes only a completed run's records", async () => {
    const otherEvent = "88888888-8888-4888-8888-888888888888";
    const otherSlot = "99999999-9999-4999-8999-999999999999";
    await db.query("SELECT harmonise_test.create_run($1, now() + interval '1 hour', $2::text[])",
      [otherRun, ["promoter", "band", "venue"]]);
    await db.query("SELECT harmonise_test.enrol_session($1, 'sess_other', 'promoter', now() + interval '10 minutes')",
      [otherRun]);
    await publish(otherEvent, otherSlot, "other");
    await publish();
    await db.query("SELECT * FROM public.test_apply_to_slot($1, $2, '', $3::json)",
      [application, slot, session("band")]);
    await db.query("SELECT * FROM public.test_invite_application($1, $2::json)",
      [application, session("promoter")]);
    await db.query("SELECT * FROM public.test_respond_to_invitation($1, 'accept', $2::json)",
      [application, session("band")]);
    await db.query("SELECT * FROM public.test_request_venue($1, $2, 'venue', $3::json)",
      [venueRequest, event, session("promoter")]);
    await db.query("SELECT * FROM public.test_save_venue_availability(true, '{}'::date[], $1::json)",
      [session("venue")]);

    await db.exec("SET ROLE harmonise_test_operator");
    try {
      await db.query("SELECT harmonise_test.complete_run($1)", [run]);
      expect((await db.query("SELECT * FROM harmonise_test.reconcile_run($1)", [run])).rows).toEqual([]);
      await db.query("SELECT harmonise_test.cleanup_run($1)", [run]);
      const history = await db.query("SELECT count(*)::int AS count FROM harmonise_test.run_history($1)", [run]);
      await db.query("SELECT harmonise_test.complete_run($1)", [run]);
      expect((await db.query("SELECT * FROM harmonise_test.reconcile_run($1)", [run])).rows).toEqual([]);
      await db.query("SELECT harmonise_test.cleanup_run($1)", [run]);
      expect((await db.query("SELECT count(*)::int AS count FROM harmonise_test.run_history($1)", [run])).rows)
        .toEqual(history.rows);
    } finally {
      await db.exec("RESET ROLE");
    }

    expect((await db.query<{ id: string }>("SELECT id FROM public.events WHERE id = ANY($1::uuid[])",
      [[event, otherEvent, baselineEvent]])).rows.map((row) => row.id).sort())
      .toEqual([baselineEvent, otherEvent].sort());
    expect((await db.query("SELECT id FROM public.performance_slots WHERE id = $1", [otherSlot])).rows)
      .toHaveLength(1);
    expect((await db.query("SELECT id FROM public.performance_slots WHERE id = $1", [slot])).rows)
      .toEqual([]);
    expect((await db.query<{ deleted_at: Date | null }>("SELECT deleted_at FROM harmonise_test.provenance WHERE run_id = $1", [run]))
      .rows.every((row) => row.deleted_at !== null)).toBe(true);
    expect((await db.query<{ operation: string }>("SELECT operation FROM harmonise_test.mutation_history WHERE run_id = $1", [run]))
      .rows.some((row) => row.operation === "DELETE")).toBe(true);
    expect((await db.query("SELECT venue_id FROM public.venue_availability")).rows).toEqual([]);
  });

  it("refuses reconciliation and cleanup for runs without a starting baseline", async () => {
    expect(legacyBaselineCaptured).toBe(false);
    await db.query("UPDATE harmonise_test.runs SET baseline_captured = false WHERE id = $1", [run]);
    await db.exec("SET ROLE harmonise_test_operator");
    try {
      await db.query("SELECT harmonise_test.complete_run($1)", [run]);
      await expect(db.query("SELECT * FROM harmonise_test.reconcile_run($1)", [run]))
        .rejects.toThrow("no verified starting baseline");
      await expect(db.query("SELECT harmonise_test.cleanup_run($1)", [run]))
        .rejects.toThrow("no verified starting baseline");
    } finally {
      await db.exec("RESET ROLE");
    }
    expect((await db.query("SELECT id FROM public.events WHERE id = $1", [baselineEvent])).rows)
      .toHaveLength(1);
  });

  it("detects an unmarked root event created after the run baseline", async () => {
    const unmarkedEvent = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    await db.query(`INSERT INTO public.events
      (id, promoter_id, title, description, starts_at, location, ticket_price_pence, capacity, status)
      VALUES ($1, 'promoter', 'Unmarked', 'Live', '2035-07-14T19:00:00Z', 'London', 0, 100, 'open')`,
    [unmarkedEvent]);
    await db.exec("SET ROLE harmonise_test_operator");
    try {
      await db.query("SELECT harmonise_test.complete_run($1)", [run]);
      expect((await db.query("SELECT issue, record_type, record_id FROM harmonise_test.reconcile_run($1)",
        [run])).rows).toEqual([{
        issue: "unmarked_or_foreign_root", record_type: "events", record_id: unmarkedEvent,
      }]);
      await expect(db.query("SELECT harmonise_test.cleanup_run($1)", [run]))
        .rejects.toThrow("Run reconciliation failed");
    } finally {
      await db.exec("RESET ROLE");
    }
    expect((await db.query("SELECT id FROM public.events WHERE id = $1", [unmarkedEvent])).rows)
      .toHaveLength(1);
    expect((await db.query("SELECT id FROM public.events WHERE id = $1", [baselineEvent])).rows)
      .toHaveLength(1);
  });

  it("aborts cleanup when provenance reconciliation finds an unmarked child", async () => {
    await publish();
    await db.exec("ALTER TABLE public.gig_applications DISABLE TRIGGER test_provenance_applications");
    try {
      await db.query(`INSERT INTO public.gig_applications
        (id, event_id, slot_id, band_id, band_name, status)
        VALUES ($1, $2, $3, 'band', 'Band', 'pending')`, [application, event, slot]);
    } finally {
      await db.exec("ALTER TABLE public.gig_applications ENABLE TRIGGER test_provenance_applications");
    }
    await db.exec("SET ROLE harmonise_test_operator");
    try {
      await db.query("SELECT harmonise_test.complete_run($1)", [run]);
      expect((await db.query("SELECT issue FROM harmonise_test.reconcile_run($1)", [run])).rows)
        .toEqual([{ issue: "unmarked_or_foreign_child" }]);
      await expect(db.query("SELECT harmonise_test.cleanup_run($1)", [run]))
        .rejects.toThrow("Run reconciliation failed");
    } finally {
      await db.exec("RESET ROLE");
    }
    expect((await db.query("SELECT id FROM public.events WHERE id = $1", [event])).rows)
      .toHaveLength(1);
    expect((await db.query("SELECT id FROM public.gig_applications WHERE id = $1", [application])).rows)
      .toHaveLength(1);
  });
});
