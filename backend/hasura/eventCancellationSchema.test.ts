// @vitest-environment node
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const db = new PGlite();
const event = "11111111-1111-4111-8111-111111111111";
const secondEvent = "22222222-2222-4222-8222-222222222222";
const slots = [
  "33333333-3333-4333-8333-333333333331",
  "33333333-3333-4333-8333-333333333332",
  "33333333-3333-4333-8333-333333333333",
];
const applications = [
  "44444444-4444-4444-8444-444444444441",
  "44444444-4444-4444-8444-444444444442",
  "44444444-4444-4444-8444-444444444443",
  "44444444-4444-4444-8444-444444444444",
];
const request = "55555555-5555-4555-8555-555555555555";
const otherRequest = "66666666-6666-4666-8666-666666666666";

function session(id: string) {
  return JSON.stringify({ "x-hasura-role": "user", "x-hasura-user-id": id });
}

async function cancel(id = event, actor = "promoter") {
  return db.query("SELECT * FROM public.cancel_event($1, $2::json)", [id, session(actor)]);
}

async function setupParticipants() {
  for (let index = 0; index < applications.length; index += 1) {
    await db.query("SELECT * FROM public.apply_to_slot($1, $2, $3, $4::json)", [
      applications[index], slots[Math.min(index, 2)], "hello", session(`band${index + 1}`),
    ]);
  }
  for (const id of applications.slice(0, 2)) {
    await db.query("SELECT * FROM public.invite_application($1, $2::json)", [id, session("promoter")]);
  }
  await db.query("SELECT * FROM public.respond_to_invitation($1, 'accept', $2::json)", [
    applications[0], session("band1"),
  ]);
  await db.query("SELECT * FROM public.decline_applications($1::uuid[], $2::json)", [
    [applications[3]], session("promoter"),
  ]);
  await db.query("SELECT * FROM public.request_venue($1, $2, 'venue', $3::json)", [
    request, event, session("promoter"),
  ]);
  await db.query("SELECT * FROM public.respond_to_venue_request($1, 'accept', $2::json)", [
    request, session("venue"),
  ]);
}

describe("event cancellation database contract", () => {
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
      const sql = await readFile(`hasura/migrations/default/${migration}/up.sql`, "utf8");
      if (migration === "1796630000000_event_cancellation") {
        await db.exec("BEGIN");
        try {
          await db.exec(sql);
          await db.exec("COMMIT");
        } catch (error) {
          await db.exec("ROLLBACK");
          throw error;
        }
      } else {
        await db.exec(sql);
      }
    }
  }, 30_000);

  beforeEach(async () => {
    await db.exec(`
      TRUNCATE public.user_accounts CASCADE;
      INSERT INTO public.user_accounts (id, email, name, account_type) VALUES
        ('promoter', 'p@example.test', 'Promoter', 'promoter'),
        ('other', 'o@example.test', 'Other', 'promoter'),
        ('band1', 'b1@example.test', 'Band 1', 'band'),
        ('band2', 'b2@example.test', 'Band 2', 'band'),
        ('band3', 'b3@example.test', 'Band 3', 'band'),
        ('band4', 'b4@example.test', 'Band 4', 'band'),
        ('venue', 'v@example.test', 'Venue', 'venue');
      INSERT INTO public.profiles (id, account_type, name, contact_email)
        SELECT id, account_type, name, email FROM public.user_accounts;
      INSERT INTO public.promoter_profiles (profile_id) VALUES ('promoter'), ('other');
      INSERT INTO public.band_profiles (profile_id)
        VALUES ('band1'), ('band2'), ('band3'), ('band4');
      INSERT INTO public.venue_profiles (profile_id) VALUES ('venue');
    `);
    await db.query(`
      INSERT INTO public.events
        (id, promoter_id, title, description, starts_at, location, ticket_price_pence, capacity, status)
      VALUES ($1, 'promoter', 'Show', 'Live', '2028-07-14T19:00:00Z', 'London', 0, 100, 'open'),
        ($2, 'promoter', 'Other', 'Live', '2028-07-14T20:00:00Z', 'London', 0, 100, 'open')
    `, [event, secondEvent]);
    for (const slot of slots) {
      await db.query(`
        INSERT INTO public.performance_slots
          (id, event_id, title, genre, start_time, duration_minutes, financial_terms, status)
        VALUES ($1, $2, 'Slot', 'Jazz', '19:30', 45, '{"type":"no_guarantee"}', 'available')
      `, [slot, event]);
    }
  });

  afterAll(async () => { await db.close(); });

  it("preserves participant decisions, booking details and the accepted venue", async () => {
    await setupParticipants();
    const termsBefore = await db.query(`
      SELECT id, invited_at, responded_at, offered_terms
      FROM public.gig_applications ORDER BY id
    `);
    await expect(cancel(event, "other")).rejects.toThrow("does not belong");
    await expect(db.query("UPDATE public.confirmed_bookings SET status = 'cancelled'"))
      .rejects.toThrow("cannot be changed");
    await expect(db.query("UPDATE public.events SET status = 'cancelled' WHERE id = $1", [event]))
      .rejects.toThrow("Use the event cancellation operation");
    await cancel();
    expect((await db.query(`
      SELECT id, invited_at, responded_at, offered_terms
      FROM public.gig_applications ORDER BY id
    `)).rows).toEqual(termsBefore.rows);
    expect((await db.query(`
      SELECT status, status_before_cancellation FROM public.gig_applications ORDER BY id
    `)).rows).toEqual([
      { status: "cancelled", status_before_cancellation: "accepted" },
      { status: "cancelled", status_before_cancellation: "invited" },
      { status: "cancelled", status_before_cancellation: "pending" },
      { status: "declined", status_before_cancellation: null },
    ]);
    expect((await db.query(`
      SELECT status, cancelled_venue_id, band_id FROM public.confirmed_bookings
    `)).rows).toEqual([{ status: "cancelled", cancelled_venue_id: "venue", band_id: "band1" }]);
    expect((await db.query(`
      SELECT status, status_before_cancellation, responded_at IS NOT NULL AS responded
      FROM public.venue_booking_requests WHERE id = $1
    `, [request])).rows).toEqual([{
      status: "cancelled", status_before_cancellation: "accepted", responded: true,
    }]);
    expect((await db.query(`
      SELECT status, status_before_cancellation, cancelled_at IS NOT NULL AS recorded
      FROM public.events WHERE id = $1
    `, [event])).rows).toEqual([{
      status: "cancelled", status_before_cancellation: "open", recorded: true,
    }]);
    await expect(cancel()).rejects.toThrow("Only draft or open");
    await expect(db.query("UPDATE public.confirmed_bookings SET status = 'confirmed'"))
      .rejects.toThrow("cannot be changed");
    await expect(db.query("UPDATE public.confirmed_bookings SET cancelled_venue_id = NULL"))
      .rejects.toThrow("cannot be changed");
    await expect(db.query("UPDATE public.events SET status = 'open' WHERE id = $1", [event]))
      .rejects.toThrow("permanent");
    await expect(db.query(
      "SELECT * FROM public.set_ticketing_access($1, 'band1', true, $2::json)",
      [event, session("promoter")],
    )).rejects.toThrow("Only confirmed bands");
    await expect(db.query("SELECT * FROM public.apply_to_slot($1, $2, '', $3::json)", [
      "77777777-7777-4777-8777-777777777777", slots[2], session("band1"),
    ])).rejects.toThrow("not available");
    await expect(db.query("SELECT * FROM public.invite_application($1, $2::json)", [
      applications[2], session("promoter"),
    ])).rejects.toThrow();
    await expect(db.query("SELECT * FROM public.respond_to_invitation($1, 'decline', $2::json)", [
      applications[1], session("band2"),
    ])).rejects.toThrow("no longer open");
    await expect(db.query("SELECT * FROM public.request_venue($1, $2, 'venue', $3::json)", [
      otherRequest, event, session("promoter"),
    ])).rejects.toThrow("Only open events");
    await expect(db.query("SELECT * FROM public.request_venue($1, $2, 'venue', $3::json)", [
      otherRequest, secondEvent, session("promoter"),
    ])).resolves.toMatchObject({ rows: [{ status: "pending" }] });
  });

  it("allows draft cancellation and rejects completed events", async () => {
    await db.query("UPDATE public.events SET status = 'draft' WHERE id = $1", [event]);
    await cancel();
    expect((await db.query("SELECT status_before_cancellation FROM public.events WHERE id = $1", [event]))
      .rows).toEqual([{ status_before_cancellation: "draft" }]);
    await db.query("UPDATE public.events SET status = 'completed' WHERE id = $1", [secondEvent]);
    await expect(cancel(secondEvent)).rejects.toThrow("Only draft or open");
  });

  it("closes ticket sales on cancellation while preserving reservations and idempotent retries", async () => {
    const typeId = "77777777-7777-4777-8777-777777777777";
    const reservationId = "88888888-8888-4888-8888-888888888888";
    const guest = JSON.stringify({ "x-hasura-role": "anonymous" });
    await db.query("SELECT * FROM public.create_ticket_type($1, $2, 'General', 1000, 3, '', $3::json)",
      [typeId, event, session("promoter")]);
    const reserve = (id: string) => db.query(
      "SELECT * FROM public.reserve_tickets($1, $2, 2, 'Alice', 'alice@example.test', $3::json)",
      [id, typeId, guest],
    );
    await reserve(reservationId);
    await cancel();
    expect((await reserve(reservationId)).rows).toEqual([{ id: reservationId }]);
    await expect(reserve("99999999-9999-4999-8999-999999999999")).rejects.toThrow("closed");
    expect((await db.query(
      "SELECT reserved_quantity::int, remaining::int FROM public.ticket_availability WHERE ticket_type_id = $1",
      [typeId],
    )).rows).toEqual([{ reserved_quantity: 2, remaining: 0 }]);
    expect((await db.query(
      "SELECT attendee_name, attendee_email, quantity FROM public.ticket_reservations WHERE id = $1",
      [reservationId],
    )).rows).toEqual([{ attendee_name: "Alice", attendee_email: "alice@example.test", quantity: 2 }]);
  });

  it("does not grant the new function or marketplace writes to an untrusted database role", async () => {
    await db.exec("CREATE ROLE cancellation_untrusted NOLOGIN");
    try {
      const privileges = await db.query<{
        execute_function: boolean;
        update_bookings: boolean;
        update_events: boolean;
      }>(`
        SELECT
          has_function_privilege('cancellation_untrusted', 'public.cancel_event(uuid,json)', 'EXECUTE') AS execute_function,
          has_table_privilege('cancellation_untrusted', 'public.confirmed_bookings', 'UPDATE') AS update_bookings,
          has_table_privilege('cancellation_untrusted', 'public.events', 'UPDATE') AS update_events
      `);
      expect(privileges.rows).toEqual([{
        execute_function: false, update_bookings: false, update_events: false,
      }]);
    } finally {
      await db.exec("DROP ROLE cancellation_untrusted");
    }
  });

  it("cancels a pending venue request but preserves an earlier rejection", async () => {
    await db.query("SELECT * FROM public.request_venue($1, $2, 'venue', $3::json)", [
      request, event, session("promoter"),
    ]);
    await db.query("SELECT * FROM public.respond_to_venue_request($1, 'reject', $2::json)", [
      request, session("venue"),
    ]);
    await db.query("SELECT * FROM public.request_venue($1, $2, 'venue', $3::json)", [
      otherRequest, event, session("promoter"),
    ]);
    await cancel();
    expect((await db.query(`
      SELECT id, status, status_before_cancellation, responded_at IS NOT NULL AS responded
      FROM public.venue_booking_requests ORDER BY id
    `)).rows).toEqual([
      { id: request, status: "rejected", status_before_cancellation: null, responded: true },
      { id: otherRequest, status: "cancelled", status_before_cancellation: "pending", responded: false },
    ]);
  });

  it("rolls back all updates if a related update fails", async () => {
    await setupParticipants();
    await db.exec(`
      CREATE FUNCTION public.fail_cancellation_test() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'injected cancellation failure'; END; $$;
      CREATE TRIGGER fail_cancellation_test BEFORE UPDATE ON public.venue_booking_requests
        FOR EACH ROW EXECUTE FUNCTION public.fail_cancellation_test();
    `);
    try {
      await expect(cancel()).rejects.toThrow("injected cancellation failure");
      expect((await db.query("SELECT status, cancelled_at FROM public.events WHERE id = $1", [event]))
        .rows).toEqual([{ status: "open", cancelled_at: null }]);
      expect((await db.query("SELECT status FROM public.confirmed_bookings")).rows)
        .toEqual([{ status: "confirmed" }]);
      expect((await db.query("SELECT status FROM public.gig_applications WHERE id = $1", [applications[0]])).rows)
        .toEqual([{ status: "accepted" }]);
    } finally {
      await db.exec(`
        DROP TRIGGER fail_cancellation_test ON public.venue_booking_requests;
        DROP FUNCTION public.fail_cancellation_test();
      `);
    }
  });
});
