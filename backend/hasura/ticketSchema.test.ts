// @vitest-environment node
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const db = new PGlite();
const event = "11111111-1111-4111-8111-111111111111";
const otherEvent = "22222222-2222-4222-8222-222222222222";
const type = "33333333-3333-4333-8333-333333333333";
const otherType = "44444444-4444-4444-8444-444444444444";
const order = "55555555-5555-4555-8555-555555555555";
const otherOrder = "66666666-6666-4666-8666-666666666666";
const user = (id: string, role = "user") => JSON.stringify({
  "x-hasura-user-id": id, "x-hasura-role": role,
});
const guest = JSON.stringify({ "x-hasura-role": "anonymous" });

async function createType(
  id = type, eventId = event, actor = user("promoter"),
  name = " General admission ", price = 1200, quantity = 3, description = "",
) {
  return db.query(`SELECT * FROM public.create_ticket_type($1, $2, $3, $4, $5, $6, $7::json)`,
    [id, eventId, name, price, quantity, description, actor]);
}
async function reserve(
  id = order, ticketType = type, quantity = 1,
  name: string | null = " Alice ", email: string | null = " ALICE@example.test ",
  actor = guest,
) {
  return db.query(`SELECT * FROM public.reserve_tickets($1, $2, $3, $4, $5, $6::json)`,
    [id, ticketType, quantity, name, email, actor]);
}

describe("active ticket database rules", () => {
  beforeAll(async () => {
    for (const path of [
      "hasura/migrations/default/001_accounts_and_profiles/up.sql",
      "hasura/migrations/default/1796574701235_events_and_performance_slots/up.sql",
      "hasura/migrations/default/1796590000000_applications_and_bookings/up.sql",
      "hasura/migrations/default/1796600000000_venue_availability_and_bookings/up.sql",
      "hasura/migrations/default/1796610000000_reviews_and_event_history/up.sql",
      "hasura/migrations/default/1796620000000_ticketing/up.sql",
    ]) await db.exec(await readFile(path, "utf8"));
  }, 30_000);
  beforeEach(async () => {
    await db.exec(`
      TRUNCATE public.user_accounts CASCADE;
      INSERT INTO public.user_accounts (id, email, name, account_type)
      VALUES ('promoter', 'p@example.test', 'Promoter', 'promoter'),
        ('other', 'o@example.test', 'Other', 'promoter'),
        ('band', 'b@example.test', 'Band', 'band'),
        ('venue', 'v@example.test', 'Venue', 'venue');
      INSERT INTO public.profiles (id, account_type, name, contact_email)
        SELECT id, account_type, name, email FROM public.user_accounts;
      INSERT INTO public.promoter_profiles (profile_id) VALUES ('promoter'), ('other');
      INSERT INTO public.band_profiles (profile_id) VALUES ('band');
      INSERT INTO public.venue_profiles (profile_id) VALUES ('venue');
      INSERT INTO public.events
        (id, promoter_id, title, description, starts_at, location, ticket_price_pence, capacity, status)
        VALUES ('${event}', 'promoter', 'Show', 'Live', '2100-01-01', 'London', 1200, 3, 'open'),
          ('${otherEvent}', 'other', 'Other show', 'Live', '2100-01-01', 'London', 0, 5, 'open');
    `);
  });
  afterAll(async () => { await db.close(); });

  it("only lets the event promoter create valid ticket types", async () => {
    await expect(createType(type, event, user("other"))).rejects.toThrow();
    await expect(createType(type, event, user("band"))).rejects.toThrow();
    await expect(createType(type, event, guest)).rejects.toThrow();
    await expect(createType(type, event, user("promoter"), " \t ")).rejects.toThrow();
    await expect(createType(type, event, user("promoter"), "General", -1)).rejects.toThrow();
    await expect(createType(type, event, user("promoter"), "General", 0, 0)).rejects.toThrow();
    const result = await createType(type, event, user("promoter"), " General admission ", 1200, 3,
      "Standing room only");
    expect(result.rows).toMatchObject([{ id: type, event_id: event, name: "General admission",
      description: "Standing room only", price_pence: 1200, quantity: 3 }]);
  });

  it("allows only the promoter to grant and revoke ticketing access for confirmed participants", async () => {
    const grant = (profile: string, active: boolean, actor = user("promoter")) => db.query(
      "SELECT * FROM public.set_ticketing_access($1, $2, $3, $4::json)", [event, profile, active, actor]);
    await expect(grant("band", true)).rejects.toThrow("confirmed");
    await expect(grant("venue", true)).rejects.toThrow("confirmed");
    await db.exec(`
      INSERT INTO public.performance_slots
        (id, event_id, title, genre, start_time, duration_minutes, financial_terms, status)
        VALUES ('77777777-7777-4777-8777-777777777777', '${event}', 'Opening', 'Soul',
          '19:30', 45, '{"type":"no_guarantee"}', 'filled');
      INSERT INTO public.gig_applications
        (id, event_id, slot_id, band_id, band_name, status, invited_at, responded_at, offered_terms)
        VALUES ('88888888-8888-4888-8888-888888888888', '${event}',
          '77777777-7777-4777-8777-777777777777', 'band', 'Band', 'accepted', now(), now(),
          '{"type":"no_guarantee"}');
      INSERT INTO public.confirmed_bookings
        (id, application_id, event_id, event_title, slot_id, slot_title,
         promoter_id, band_id, band_name, starts_at, financial_terms)
        VALUES ('99999999-9999-4999-8999-999999999999', '88888888-8888-4888-8888-888888888888',
          '${event}', 'Show', '77777777-7777-4777-8777-777777777777', 'Opening',
          'promoter', 'band', 'Band', '2100-01-01', '{"type":"no_guarantee"}');
      INSERT INTO public.venue_booking_requests
        (id, event_id, event_title, promoter_name, event_date, venue_id, status, responded_at)
        VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '${event}', 'Show', 'Promoter',
          '2100-01-01', 'venue', 'accepted', now());
    `);
    await expect(grant("band", true, user("other"))).rejects.toThrow();
    await expect(grant("band", true, guest)).rejects.toThrow();
    await expect(createType(type, event, user("band"))).rejects.toThrow();
    await grant("band", true);
    await grant("venue", true);
    await expect(createType(type, event, user("band"))).resolves.toBeDefined();
    await expect(createType(otherType, event, user("venue"))).resolves.toBeDefined();
    await grant("band", false);
    await expect(createType(type, event, user("band"))).rejects.toThrow();
    const rows = await db.query("SELECT profile_id, active FROM public.ticketing_grants ORDER BY profile_id");
    expect(rows.rows).toEqual([{ profile_id: "band", active: false }, { profile_id: "venue", active: true }]);
  });

  it("retries the same ticket type identifier without creating duplicates", async () => {
    await createType();
    await expect(createType(type, event, user("promoter"), "Different")).rejects.toThrow("identifier");
    await db.query("UPDATE public.events SET status = 'completed' WHERE id = $1", [event]);
    const retried = await createType();
    expect(retried.rows).toMatchObject([{ id: type, name: "General admission" }]);
    const result = await db.query("SELECT id FROM public.ticket_types");
    expect(result.rows).toHaveLength(1);
  });

  it("does not create types or reserve tickets for closed or past events", async () => {
    await createType();
    await db.query("UPDATE public.events SET status = 'cancelled' WHERE id = $1", [event]);
    await expect(createType(otherType)).rejects.toThrow();
    await expect(reserve()).rejects.toThrow();
    await db.query("UPDATE public.events SET status = 'open', starts_at = '2000-01-01' WHERE id = $1", [event]);
    await expect(createType(otherType)).rejects.toThrow();
    await expect(reserve()).rejects.toThrow();
  });

  it("creates a guest reservation with a price snapshot and a receipt without personal data", async () => {
    await createType();
    const result = await reserve(order, type, 2);
    expect(result.rows).toEqual([{ id: order }]);
    expect(result.rows[0]).not.toHaveProperty("attendee_email");
    expect(result.rows[0]).not.toHaveProperty("attendee_name");
    const stored = await db.query(`SELECT attendee_name, attendee_email, quantity,
      unit_price_pence, total_pence::int FROM public.ticket_reservations`);
    expect(stored.rows).toEqual([{ attendee_name: "Alice", attendee_email: "alice@example.test",
      quantity: 2, unit_price_pence: 1200, total_pence: 2400 }]);
  });

  it("enforces both type quantity and event capacity across multiple types", async () => {
    await createType(type, event, user("promoter"), "First", 100, 2);
    await createType(otherType, event, user("promoter"), "Second", 200, 3);
    await reserve(order, type, 2);
    await expect(reserve(otherOrder, type)).rejects.toThrow();
    await expect(reserve(otherOrder, otherType, 2)).rejects.toThrow();
    await reserve(otherOrder, otherType);
    const availability = await db.query(`
      SELECT ticket_type_id, reserved_quantity::int, remaining::int
      FROM public.ticket_availability ORDER BY ticket_type_id
    `);
    expect(availability.rows).toEqual([
      { ticket_type_id: type, reserved_quantity: 2, remaining: 0 },
      { ticket_type_id: otherType, reserved_quantity: 1, remaining: 0 },
    ]);
  });

  it("serializes simultaneous reservations so event and ticket quantities cannot be oversold", async () => {
    await createType(type, event, user("promoter"), "General", 1200, 3);
    const results = await Promise.allSettled([
      reserve(order, type, 2, "Alice", "alice@example.test"),
      reserve(otherOrder, type, 2, "Bea", "bea@example.test"),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    const totals = await db.query(`
      SELECT COALESCE(sum(quantity), 0)::int AS reserved,
        (SELECT remaining::int FROM public.ticket_availability WHERE ticket_type_id = $1) AS remaining
      FROM public.ticket_reservations WHERE event_id = $2
    `, [type, event]);
    expect(totals.rows).toEqual([{ reserved: 2, remaining: 1 }]);
  });

  it("prevents reducing event capacity below existing reservations", async () => {
    await createType();
    await reserve(order, type, 2);
    await expect(db.query(
      "UPDATE public.events SET capacity = 1 WHERE id = $1", [event],
    )).rejects.toThrow("reserved tickets");
    const result = await db.query("SELECT capacity FROM public.events WHERE id = $1", [event]);
    expect(result.rows).toEqual([{ capacity: 3 }]);
  });

  it("retries the same reservation id without double-booking, including after sales close", async () => {
    await createType();
    await reserve(order, type, 2);
    await expect(reserve(order, type, 1)).rejects.toThrow("reservation");
    await expect(reserve(order, type, 2, "Another", "alice@example.test")).rejects.toThrow("reservation");
    await db.query("UPDATE public.events SET status = 'completed' WHERE id = $1", [event]);
    const retried = await reserve(order, type, 2);
    expect(retried.rows).toEqual([{ id: order }]);
    const rows = await db.query("SELECT id FROM public.ticket_reservations");
    expect(rows.rows).toHaveLength(1);
  });

  it("limits each reservation and each email across an event's ticket types to four", async () => {
    await db.query("UPDATE public.events SET capacity = 20 WHERE id = $1", [event]);
    await createType(type, event, user("promoter"), "First", 100, 10);
    await createType(otherType, event, user("promoter"), "Second", 100, 10);
    await expect(reserve(order, type, 5)).rejects.toThrow("four");
    await reserve(order, type, 3);
    await reserve(order, type, 3);
    await expect(reserve(otherOrder, otherType, 2, "Alice", "alice@EXAMPLE.test"))
      .rejects.toThrow("four");
    await reserve(otherOrder, otherType, 1, "Alice", "alice@EXAMPLE.test");
    await expect(reserve("77777777-7777-4777-8777-777777777777", otherType, 1,
      "Other", "other@example.test")).resolves.toBeDefined();
  });

  it("rejects invalid quantities, attendee details, sessions and missing types", async () => {
    await createType();
    await expect(reserve(order, type, 0)).rejects.toThrow();
    await expect(reserve(order, type, -1)).rejects.toThrow();
    await expect(reserve(order, type, 1, " \t ", "a@example.test")).rejects.toThrow();
    await expect(reserve(order, type, 1, null, "a@example.test")).rejects.toThrow();
    await expect(reserve(order, type, 1, "Alice", "invalid")).rejects.toThrow();
    await expect(reserve(order, type, 1, "Alice", null)).rejects.toThrow();
    await expect(reserve(order, type, 1, "Alice", "a@example.test", user("band", "admin")))
      .rejects.toThrow();
    await expect(reserve(order, otherType)).rejects.toThrow();
    const result = await db.query("SELECT id FROM public.ticket_reservations");
    expect(result.rows).toEqual([]);
  });

  it("prevents modifying ticket types and reservations after creation", async () => {
    await createType();
    await reserve();
    await expect(db.query("UPDATE public.ticket_types SET price_pence = 1")).rejects.toThrow();
    await expect(db.query("DELETE FROM public.ticket_reservations")).rejects.toThrow();
  });

  it("removes identifying details 28 days after event start without losing totals or allowing re-use", async () => {
    const publicPrivileges = await db.query(`SELECT privilege_type FROM information_schema.routine_privileges
      WHERE specific_schema = 'public' AND routine_name = 'anonymise_expired_ticket_reservations'
        AND grantee = 'PUBLIC'`);
    expect(publicPrivileges.rows).toEqual([]);
    await createType();
    await reserve(order, type, 2);
    await db.query("UPDATE public.events SET starts_at = now() - interval '28 days' + interval '1 minute' WHERE id = $1", [event]);
    await expect(db.query("UPDATE public.ticket_reservations SET attendee_name = NULL, attendee_email = NULL"))
      .rejects.toThrow();
    expect((await db.query("SELECT public.anonymise_expired_ticket_reservations() AS count")).rows)
      .toEqual([{ count: 0 }]);
    await db.query("UPDATE public.events SET starts_at = now() - interval '28 days' WHERE id = $1", [event]);
    await expect(db.query(`UPDATE public.ticket_reservations
      SET attendee_name = NULL, attendee_email = NULL, quantity = 1`)).rejects.toThrow();
    expect((await db.query("SELECT public.anonymise_expired_ticket_reservations() AS count")).rows)
      .toEqual([{ count: 1 }]);
    expect((await db.query("SELECT public.anonymise_expired_ticket_reservations() AS count")).rows)
      .toEqual([{ count: 0 }]);
    expect((await db.query(`SELECT id, attendee_name, attendee_email, quantity,
      total_pence::int FROM public.ticket_reservations`)).rows)
      .toEqual([{ id: order, attendee_name: null, attendee_email: null, quantity: 2, total_pence: 2400 }]);
    await expect(reserve(order, type, 2)).rejects.toThrow("removed");
    await expect(db.query("DELETE FROM public.ticket_reservations")).rejects.toThrow();
  });

  it("rolls the draft back without removing events", async () => {
    const down = await readFile("hasura/migrations/default/1796620000000_ticketing/down.sql", "utf8");
    const up = await readFile("hasura/migrations/default/1796620000000_ticketing/up.sql", "utf8");
    await db.exec(down);
    try {
      const result = await db.query(`SELECT to_regclass('public.ticket_reservations')::text AS tickets,
        to_regclass('public.events')::text AS events`);
      expect(result.rows).toEqual([{ tickets: null, events: "events" }]);
    } finally { await db.exec(up); }
  });
});
