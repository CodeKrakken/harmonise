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
const requestId = "33333333-3333-4333-8333-333333333333";
const secondRequestId = "44444444-4444-4444-8444-444444444444";

function session(userId: string, role = "user") {
  return JSON.stringify({
    "x-hasura-user-id": userId,
    "x-hasura-role": role,
  });
}

async function saveAvailability(
  venueId: string,
  enabled: boolean,
  dates: (string | null)[],
  userId = venueId,
  role = "user",
) {
  return db.query(`
    SELECT venue_id, calendar_enabled, available_dates::text[] AS available_dates
    FROM public.save_venue_availability($1, $2::date[], $3::json)
  `, [enabled, dates, session(userId, role)]);
}

async function requestVenue(
  id: string,
  event: string,
  venue: string,
  promoter: string,
) {
  return db.query(`
    SELECT * FROM public.request_venue($1, $2, $3, $4::json)
  `, [id, event, venue, session(promoter)]);
}

async function respondToVenue(
  id: string,
  venue: string,
  decision: string,
) {
  return db.query(`
    SELECT * FROM public.respond_to_venue_request($1, $2, $3::json)
  `, [id, decision, session(venue)]);
}

describe("active venue availability and booking schema", () => {
  beforeAll(async () => {
    const accounts = await readFile(
      "hasura/migrations/default/001_accounts_and_profiles/up.sql",
      "utf8",
    );
    const events = await readFile(
      "hasura/migrations/default/1796574701235_events_and_performance_slots/up.sql",
      "utf8",
    );
    const applications = await readFile(
      "hasura/migrations/default/1796590000000_applications_and_bookings/up.sql",
      "utf8",
    );
    const venues = await readFile(
      "hasura/migrations/default/1796600000000_venue_availability_and_bookings/up.sql",
      "utf8",
    );
    await db.exec(accounts);
    await db.exec(events);
    await db.exec(applications);
    await db.exec(venues);
  }, 30_000);

  beforeEach(async () => {
    await db.exec(`
      TRUNCATE public.user_accounts CASCADE;
      INSERT INTO public.user_accounts
        (id, email, name, account_type)
      VALUES
        ('promoter', 'p@example.test', 'Promoter', 'promoter'),
        ('other-promoter', 'p2@example.test', 'Other promoter', 'promoter'),
        ('venue', 'v@example.test', 'Venue', 'venue'),
        ('other-venue', 'v2@example.test', 'Other venue', 'venue');
      INSERT INTO public.profiles
        (id, account_type, name, contact_email)
      SELECT id, account_type, name, email FROM public.user_accounts;
      INSERT INTO public.promoter_profiles (profile_id)
        VALUES ('promoter'), ('other-promoter');
      INSERT INTO public.venue_profiles (profile_id)
        VALUES ('venue'), ('other-venue');
      INSERT INTO public.events (
        id, promoter_id, title, description, starts_at, location,
        ticket_price_pence, capacity, status
      ) VALUES
        ('11111111-1111-4111-8111-111111111111', 'promoter', 'Show', 'Live',
          '2027-07-14T23:30:00Z', 'London', 1200, 100, 'open'),
        ('22222222-2222-4222-8222-222222222222', 'promoter', 'Second show', 'Live',
          '2027-07-15T12:00:00Z', 'London', 1200, 100, 'open')
    `);
  });

  afterAll(async () => {
    await db.close();
  });

  it("saves deduplicated availability only for the signed-in venue", async () => {
    await expect(saveAvailability("promoter", true, ["2027-07-15"]))
      .rejects.toThrow("Only venues can manage availability.");
    await expect(saveAvailability("venue", true, ["2027-07-15", null]))
      .rejects.toThrow("Enter valid availability dates.");
    await expect(saveAvailability("venue", true, ["2027-07-15"], "venue", "anonymous"))
      .rejects.toThrow("Only venues can manage availability.");

    await expect(saveAvailability(
      "venue", true, ["2027-07-15", "2027-07-16", "2027-07-15"],
    )).resolves.toMatchObject({ rows: [{
      venue_id: "venue",
      calendar_enabled: true,
      available_dates: ["2027-07-15", "2027-07-16"],
    }] });
    await expect(saveAvailability("venue", false, []))
      .resolves.toMatchObject({ rows: [{
        calendar_enabled: false,
        available_dates: [],
      }] });
  });

  it("allows a promoter to request an advertised venue for its open event", async () => {
    await expect(requestVenue(requestId, eventId, "venue", "other-promoter"))
      .rejects.toThrow("This event does not belong to you.");
    await expect(requestVenue(requestId, eventId, "missing", "promoter"))
      .rejects.toThrow("Venue not found.");
    await expect(requestVenue(requestId, eventId, "venue", "venue"))
      .rejects.toThrow("Only promoters can request a venue.");

    await saveAvailability("venue", true, ["2027-07-15"]);
    await expect(requestVenue(requestId, eventId, "venue", "promoter"))
      .resolves.toMatchObject({ rows: [{
        event_id: eventId,
        venue_id: "venue",
        status: "pending",
      }] });
    const stored = await db.query(`
      SELECT event_date::text AS event_date FROM public.venue_booking_requests
      WHERE id = $1
    `, [requestId]);
    expect(stored.rows).toEqual([{ event_date: "2027-07-15" }]);
    await expect(requestVenue(secondRequestId, eventId, "other-venue", "promoter"))
      .rejects.toThrow("An active venue request already exists.");
  });

  it("rejects unavailable dates but leaves events without a venue valid", async () => {
    await saveAvailability("venue", true, ["2027-07-16"]);
    await expect(requestVenue(requestId, eventId, "venue", "promoter"))
      .rejects.toThrow("This venue is not available on the event date.");

    const optionalEvent = await db.query(
      "SELECT id, status FROM public.events WHERE id = $1",
      [eventId],
    );
    const acceptedVenues = await db.query(
      "SELECT * FROM public.accepted_event_venues WHERE event_id = $1",
      [eventId],
    );
    expect(optionalEvent.rows).toEqual([{ id: eventId, status: "open" }]);
    expect(acceptedVenues.rows).toEqual([]);
  });

  it("lets only the requested venue accept or reject a pending booking", async () => {
    await requestVenue(requestId, eventId, "venue", "promoter");
    await expect(respondToVenue(requestId, "other-venue", "accept"))
      .rejects.toThrow("This request does not belong to your venue.");
    await expect(respondToVenue(requestId, "venue", "cancel"))
      .rejects.toThrow("Choose to accept or reject the request.");

    await expect(respondToVenue(requestId, "venue", "accept"))
      .resolves.toMatchObject({ rows: [{ status: "accepted" }] });
    await expect(respondToVenue(requestId, "venue", "reject"))
      .rejects.toThrow("This venue request is no longer pending.");
    await expect(db.query(
      "SELECT event_id, venue_id FROM public.accepted_event_venues",
    )).resolves.toMatchObject({ rows: [{ event_id: eventId, venue_id: "venue" }] });
  });

  it("prevents a venue accepting two events on the same London date", async () => {
    await requestVenue(requestId, eventId, "venue", "promoter");
    await respondToVenue(requestId, "venue", "accept");
    await expect(requestVenue(secondRequestId, secondEventId, "venue", "promoter"))
      .rejects.toThrow("This venue is already booked on the event date.");
  });

  it("allows another venue request after a rejection and keeps rejection private", async () => {
    await requestVenue(requestId, eventId, "venue", "promoter");
    await respondToVenue(requestId, "venue", "reject");
    await expect(requestVenue(secondRequestId, eventId, "other-venue", "promoter"))
      .resolves.toMatchObject({ rows: [{ status: "pending", venue_id: "other-venue" }] });

    const status = await db.query(
      "SELECT status FROM public.venue_booking_requests WHERE id = $1",
      [requestId],
    );
    expect(status.rows).toEqual([{ status: "rejected" }]);
  });
});
