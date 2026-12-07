// @vitest-environment node
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const db = new PGlite();
const event = "11111111-1111-4111-8111-111111111111";
const openEvent = "22222222-2222-4222-8222-222222222222";
const slot = "33333333-3333-4333-8333-333333333333";
const application = "44444444-4444-4444-8444-444444444444";
const request = "55555555-5555-4555-8555-555555555555";

describe("active completed event history", () => {
  beforeAll(async () => {
    for (const path of [
      "hasura/migrations/default/001_accounts_and_profiles/up.sql",
      "hasura/migrations/default/1796574701235_events_and_performance_slots/up.sql",
      "hasura/migrations/default/1796590000000_applications_and_bookings/up.sql",
      "hasura/migrations/default/1796600000000_venue_availability_and_bookings/up.sql",
      "hasura/migrations/default/1796610000000_reviews_and_event_history/up.sql",
    ]) await db.exec(await readFile(path, "utf8"));
    await db.exec(`
      INSERT INTO public.user_accounts (id, email, name, account_type)
      VALUES ('promoter', 'p@example.test', 'Promoter', 'promoter'),
        ('band', 'b@example.test', 'Band', 'band'),
        ('venue', 'v@example.test', 'Venue', 'venue');
      INSERT INTO public.profiles (id, account_type, name, contact_email)
        SELECT id, account_type, name, email FROM public.user_accounts;
      INSERT INTO public.promoter_profiles (profile_id) VALUES ('promoter');
      INSERT INTO public.band_profiles (profile_id) VALUES ('band');
      INSERT INTO public.venue_profiles (profile_id) VALUES ('venue');
      INSERT INTO public.events
        (id, promoter_id, title, description, starts_at, location, ticket_price_pence, capacity, status)
        VALUES ('${event}', 'promoter', 'Past show', 'Live', '2000-01-01', 'London', 0, 100, 'completed'),
          ('${openEvent}', 'promoter', 'Open show', 'Live', '2100-01-01', 'London', 0, 100, 'open');
      INSERT INTO public.performance_slots
        (id, event_id, title, genre, start_time, duration_minutes, financial_terms, status)
        VALUES ('${slot}', '${event}', 'Opening', 'Soul', '19:30', 45, '{"type":"no_guarantee"}', 'filled');
      INSERT INTO public.gig_applications
        (id, event_id, slot_id, band_id, band_name, status, invited_at, responded_at, offered_terms)
        VALUES ('${application}', '${event}', '${slot}', 'band', 'Band', 'accepted',
          now(), now(), '{"type":"no_guarantee"}');
      INSERT INTO public.confirmed_bookings
        (application_id, event_id, event_title, slot_id, slot_title, promoter_id,
         band_id, band_name, starts_at, financial_terms)
        VALUES ('${application}', '${event}', 'Past show', '${slot}', 'Opening',
          'promoter', 'band', 'Band', '2000-01-01', '{"type":"no_guarantee"}');
      INSERT INTO public.venue_booking_requests
        (id, event_id, event_title, promoter_name, event_date, venue_id, status, responded_at)
        VALUES ('${request}', '${event}', 'Past show', 'Promoter', '2000-01-01', 'venue', 'accepted', now());
    `);
  }, 60_000);
  afterAll(async () => { await db.close(); });

  it("exposes completed events only for their confirmed participants", async () => {
    const result = await db.query(`
      SELECT profile_id, event_id, title FROM public.completed_event_history ORDER BY profile_id
    `);
    expect(result.rows).toEqual([
      { profile_id: "band", event_id: event, title: "Past show" },
      { profile_id: "promoter", event_id: event, title: "Past show" },
      { profile_id: "venue", event_id: event, title: "Past show" },
    ]);
  });

  it("only attributes a venue after acceptance and excludes future events", async () => {
    await db.query("UPDATE public.venue_booking_requests SET status = 'rejected' WHERE id = $1", [request]);
    await db.query("UPDATE public.events SET status = 'completed' WHERE id = $1", [openEvent]);
    const participants = await db.query(`
      SELECT profile_id FROM public.completed_event_history ORDER BY profile_id
    `);
    expect(participants.rows).toEqual([{ profile_id: "band" }, { profile_id: "promoter" }]);
  });

  it("can roll back the history view without removing the event schema", async () => {
    const down = await readFile(
      "hasura/migrations/default/1796610000000_reviews_and_event_history/down.sql",
      "utf8",
    );
    await db.exec(down);
    const result = await db.query(`
      SELECT to_regclass('public.completed_event_history')::text AS history,
        to_regclass('public.review_reputation')::text AS reputation,
        to_regclass('public.reviews')::text AS reviews,
        to_regclass('public.confirmed_bookings')::text AS bookings
    `);
    expect(result.rows).toEqual([{
      history: null, reputation: null, reviews: null, bookings: "confirmed_bookings",
    }]);
  });
});
