// @vitest-environment node
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";

const db = new PGlite();
const eventId = "11111111-1111-4111-8111-111111111111";
const secondEventId = "22222222-2222-4222-8222-222222222222";
const slotId = "33333333-3333-4333-8333-333333333333";

async function insertEvent(
  id: string,
  startsAt = "2027-07-14T23:30:00Z",
) {
  await db.query(`
    INSERT INTO public.events (
      id, promoter_id, title, description, starts_at,
      location, ticket_price_pence, capacity, status
    ) VALUES ($1, 'promoter', 'Show', 'Live',
      $2, 'London', 1200, 100, 'open')
  `, [id, startsAt]);
}

describe("event and booking database constraints", () => {
  beforeAll(async () => {
    const accounts = await readFile(
      "hasura/migrations/default/" +
        "001_accounts_and_profiles/up.sql",
      "utf8",
    );
    const bookings = await readFile(
      "hasura/drafts/" +
        "003_events_and_bookings/up.sql",
      "utf8",
    );
    await db.exec(accounts);
    await db.exec(bookings);
  });

  beforeEach(async () => {
    await db.exec(`
      TRUNCATE public.user_accounts CASCADE;
      INSERT INTO public.user_accounts
        (id, email, name, account_type)
      VALUES
        ('promoter', 'p@example.test', 'Promoter', 'promoter'),
        ('band', 'b@example.test', 'Band', 'band'),
        ('band2', 'b2@example.test', 'Band 2', 'band'),
        ('venue', 'v@example.test', 'Venue', 'venue');
      INSERT INTO public.profiles
        (id, account_type, name, contact_email)
      SELECT id, account_type, name, email
      FROM public.user_accounts;
      INSERT INTO public.promoter_profiles (profile_id)
        VALUES ('promoter');
      INSERT INTO public.band_profiles (profile_id)
        VALUES ('band'), ('band2');
      INSERT INTO public.venue_profiles (profile_id)
        VALUES ('venue');
    `);
  });

  afterAll(async () => {
    await db.close();
  });

  it("uses London dates for summer event times", async () => {
    await insertEvent(eventId);
    await insertEvent(
      secondEventId,
      "2027-01-14T23:30:00Z",
    );
    const result = await db.query<{ event_date: string }>(`
      SELECT event_date::text FROM public.events WHERE id = $1
    `, [eventId]);
    const winter = await db.query<{ event_date: string }>(`
      SELECT event_date::text FROM public.events WHERE id = $1
    `, [secondEventId]);

    expect(result.rows[0].event_date).toBe("2027-07-15");
    expect(winter.rows[0].event_date).toBe("2027-01-14");
  });

  it("requires an existing promoter to create an event", async () => {
    await expect(db.query(`
      INSERT INTO public.events (
        id, promoter_id, title, description, starts_at,
        location, ticket_price_pence, capacity, status
      ) VALUES ($1, 'band', 'Show', 'Live',
        '2027-07-14T19:00:00Z', 'London', 1200, 100, 'open')
    `, [eventId])).rejects.toThrow();
  });

  it("prevents duplicate applications and active invitations", async () => {
    await insertEvent(eventId);
    await db.query(`
      INSERT INTO public.performance_slots
        (id, event_id, title, genre, start_time,
         duration_minutes, financial_terms, status)
      VALUES ($1, $2, 'Opening', 'Soul', '19:30', 45,
        '{"type":"no_guarantee"}', 'available')
    `, [slotId, eventId]);
    await db.query(`
      INSERT INTO public.gig_applications
        (id, event_id, slot_id, band_id, status)
      VALUES ('44444444-4444-4444-8444-444444444444',
        $1, $2, 'band', 'invited')
    `, [eventId, slotId]);

    await expect(db.query(`
      INSERT INTO public.gig_applications
        (id, event_id, slot_id, band_id, status)
      VALUES ('55555555-5555-4555-8555-555555555555',
        $1, $2, 'band', 'pending')
    `, [eventId, slotId])).rejects.toThrow();
    await expect(db.query(`
      INSERT INTO public.gig_applications
        (id, event_id, slot_id, band_id, status)
      VALUES ('66666666-6666-4666-8666-666666666666',
        $1, $2, 'band2', 'invited')
    `, [eventId, slotId])).rejects.toThrow();
  });

  it("rejects malformed or negative financial terms", async () => {
    await insertEvent(eventId);
    const insertSlot = `
      INSERT INTO public.performance_slots
        (id, event_id, title, genre, start_time,
         duration_minutes, financial_terms, status)
      VALUES ($1, $2, 'Opening', 'Soul', '19:30', 45,
        $3::jsonb, 'available')
    `;

    await expect(db.query(insertSlot, [
      slotId,
      eventId,
      JSON.stringify({ type: "unknown" }),
    ])).rejects.toThrow();
    await expect(db.query(insertSlot, [
      slotId,
      eventId,
      JSON.stringify({ type: "fixed_fee", amountPence: -1 }),
    ])).rejects.toThrow();
    await expect(db.query(insertSlot, [
      slotId,
      eventId,
      JSON.stringify({
        type: "percentage_ticket_revenue",
        percentage: 101,
      }),
    ])).rejects.toThrow();
  });

  it.each([
    { type: "fixed_fee", amountPence: 5000 },
    { type: "percentage_ticket_revenue", percentage: 20 },
    { type: "door_split", bandPercentage: 50 },
    {
      type: "guaranteed_minimum_plus_percentage",
      minimumPence: 1000,
      percentage: 10,
    },
    { type: "no_guarantee" },
  ])("accepts valid $type terms", async (terms) => {
    await insertEvent(eventId);
    await expect(db.query(`
      INSERT INTO public.performance_slots
        (id, event_id, title, genre, start_time,
         duration_minutes, financial_terms, status)
      VALUES ($1, $2, 'Opening', 'Soul', '19:30', 45,
        $3::jsonb, 'available')
    `, [slotId, eventId, JSON.stringify(terms)]))
      .resolves.toBeDefined();
  });

  it("prevents double-booking a venue on the same London date", async () => {
    await insertEvent(eventId);
    await insertEvent(
      secondEventId,
      "2027-07-15T18:00:00Z",
    );
    await db.query(`
      INSERT INTO public.venue_booking_requests
        (id, event_id, event_date, venue_id, status)
      VALUES ('77777777-7777-4777-8777-777777777777',
        $1, '2027-07-15', 'venue', 'accepted')
    `, [eventId]);

    await expect(db.query(`
      INSERT INTO public.venue_booking_requests
        (id, event_id, event_date, venue_id, status)
      VALUES ('88888888-8888-4888-8888-888888888888',
        $1, '2027-07-15', 'venue', 'accepted')
    `, [secondEventId])).rejects.toThrow();
  });

  it("rejects a venue request with a mismatched event date", async () => {
    await insertEvent(eventId);

    await expect(db.query(`
      INSERT INTO public.venue_booking_requests
        (id, event_id, event_date, venue_id, status)
      VALUES ('77777777-7777-4777-8777-777777777777',
        $1, '2027-07-14', 'venue', 'pending')
    `, [eventId])).rejects.toThrow();
  });
});
