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
const secondSlotId = "66666666-6666-4666-8666-666666666666";
const applicationId = "44444444-4444-4444-8444-444444444444";
const secondApplicationId = "55555555-5555-4555-8555-555555555555";
const venueRequestId = "77777777-7777-4777-8777-777777777777";
const secondVenueRequestId = "88888888-8888-4888-8888-888888888888";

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

async function insertSlot() {
  await db.query(`
    INSERT INTO public.performance_slots
      (id, event_id, title, genre, start_time,
       duration_minutes, financial_terms, status)
    VALUES ($1, $2, 'Opening', 'Soul', '19:30', 45,
      '{"type":"fixed_fee","amountPence":5000}', 'available')
  `, [slotId, eventId]);
}

function session(userId: string) {
  return JSON.stringify({
    "x-hasura-user-id": userId,
    "x-hasura-role": "user",
  });
}

async function apply(id: string, bandId: string) {
  return db.query(`
    SELECT * FROM public.apply_to_slot($1, $2, $3, $4::json)
  `, [id, slotId, " We would love to play. ", session(bandId)]);
}

async function invite(id: string, promoterId: string) {
  return db.query(`
    SELECT * FROM public.invite_application($1, $2::json)
  `, [id, session(promoterId)]);
}

async function respond(
  id: string,
  bandId: string,
  decision: string,
) {
  return db.query(`
    SELECT * FROM public.respond_to_invitation($1, $2, $3::json)
  `, [id, decision, session(bandId)]);
}

async function decline(ids: string[], promoterId: string) {
  return db.query(`
    SELECT * FROM public.decline_applications($1::uuid[], $2::json)
  `, [ids, session(promoterId)]);
}

async function saveVenueAvailability(
  venueId: string,
  enabled: boolean,
  dates: (string | null)[],
) {
  return db.query(`
    SELECT venue_id, calendar_enabled,
      available_dates::text[] AS available_dates
    FROM public.save_venue_availability($1, $2::date[], $3::json)
  `, [enabled, dates, session(venueId)]);
}

async function requestVenue(
  id: string,
  requestedEventId: string,
  venueId: string,
  promoterId: string,
) {
  return db.query(`
    SELECT * FROM public.request_venue($1, $2, $3, $4::json)
  `, [id, requestedEventId, venueId, session(promoterId)]);
}

async function respondToVenue(
  id: string,
  venueId: string,
  decision: string,
) {
  return db.query(`
    SELECT * FROM public.respond_to_venue_request(
      $1, $2, $3::json
    )
  `, [id, decision, session(venueId)]);
}

const eventSlot = {
  id: slotId,
  title: "Opening",
  genre: "Soul",
  startTime: "19:30",
  durationMinutes: 45,
  financialTerms: { type: "fixed_fee", amountPence: 5000 },
  status: "available",
};

async function publishEvent(
  id: string,
  promoterId: string,
  slots: unknown,
  options: {
    title?: string;
    startsAt?: string;
    capacity?: number;
  } = {},
) {
  return db.query(`
    SELECT * FROM public.publish_event(
      $1, $2, $3, $4::text, $5, $6, $7, $8::jsonb, $9::json
    )
  `, [
    id,
    options.title ?? " Show ",
    " Live ",
    options.startsAt ?? "2027-07-14T23:30:00Z",
    " London ",
    1200,
    options.capacity ?? 100,
    JSON.stringify(slots),
    session(promoterId),
  ]);
}

async function editEvent(
  id: string,
  promoterId: string,
  slots: unknown,
  options: {
    title?: string;
    startsAt?: string;
  } = {},
) {
  return db.query(`
    SELECT * FROM public.edit_event(
      $1, $2, $3, $4::text, $5, $6, $7, $8::jsonb, $9::json
    )
  `, [
    id,
    options.title ?? " Updated show ",
    " Updated live music ",
    options.startsAt ?? "2027-07-14T20:00:00Z",
    " Camden ",
    1500,
    120,
    JSON.stringify(slots),
    session(promoterId),
  ]);
}

async function completeEvent(id: string, promoterId: string) {
  return db.query(`
    SELECT * FROM public.complete_event($1, $2::json)
  `, [id, session(promoterId)]);
}

describe("event and booking database constraints", () => {
  beforeAll(async () => {
    const accounts = await readFile(
      "hasura/migrations/default/" +
        "001_accounts_and_profiles/up.sql",
      "utf8",
    );
    const events = await readFile(
      "hasura/migrations/default/" +
        "1796574701235_events_and_performance_slots/up.sql",
      "utf8",
    );
    const bookings = await readFile(
      "hasura/drafts/" +
        "003_events_and_bookings/up.sql",
      "utf8",
    );
    await db.exec(accounts);
    await db.exec(events);
    await db.exec(bookings);
  }, 30_000);

  beforeEach(async () => {
    await db.exec(`
      TRUNCATE public.user_accounts CASCADE;
      INSERT INTO public.user_accounts
        (id, email, name, account_type)
      VALUES
        ('promoter', 'p@example.test', 'Promoter', 'promoter'),
        ('promoter2', 'p2@example.test', 'Promoter 2', 'promoter'),
        ('band', 'b@example.test', 'Band', 'band'),
        ('band2', 'b2@example.test', 'Band 2', 'band'),
        ('venue', 'v@example.test', 'Venue', 'venue'),
        ('venue2', 'v2@example.test', 'Venue 2', 'venue');
      INSERT INTO public.profiles
        (id, account_type, name, contact_email)
      SELECT id, account_type, name, email
      FROM public.user_accounts;
      INSERT INTO public.promoter_profiles (profile_id)
        VALUES ('promoter'), ('promoter2');
      INSERT INTO public.band_profiles (profile_id)
        VALUES ('band'), ('band2');
      INSERT INTO public.venue_profiles (profile_id)
        VALUES ('venue'), ('venue2');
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

  it("publishes an open event and its slots for the signed-in promoter", async () => {
    await expect(publishEvent(eventId, "band", [eventSlot]))
      .rejects.toThrow("Only promoters can publish events.");
    const result = await publishEvent(eventId, "promoter", [eventSlot]);

    expect(result.rows).toMatchObject([{
      id: eventId,
      promoter_id: "promoter",
      title: "Show",
      description: "Live",
      location: "London",
      status: "open",
    }]);
    const slots = await db.query(`
      SELECT id, event_id, title, genre, start_time::text,
        duration_minutes, financial_terms, status
      FROM public.performance_slots WHERE event_id = $1
    `, [eventId]);
    expect(slots.rows).toEqual([{
      id: slotId,
      event_id: eventId,
      title: "Opening",
      genre: "Soul",
      start_time: "19:30:00",
      duration_minutes: 45,
      financial_terms: { type: "fixed_fee", amountPence: 5000 },
      status: "available",
    }]);
  });

  it("rolls back event creation when a slot is invalid", async () => {
    const invalidSlot = {
      ...eventSlot,
      id: secondApplicationId,
      financialTerms: { type: "fixed_fee", amountPence: -1 },
    };
    await expect(publishEvent(eventId, "promoter", [
      eventSlot,
      invalidSlot,
    ])).rejects.toThrow("performance_slots_financial_terms_check");
    const events = await db.query(
      "SELECT id FROM public.events WHERE id = $1", [eventId],
    );
    const slots = await db.query(
      "SELECT id FROM public.performance_slots WHERE event_id = $1",
      [eventId],
    );
    expect(events.rows).toEqual([]);
    expect(slots.rows).toEqual([]);
  });

  it("edits only the owner's open event and preserves existing slot state", async () => {
    await publishEvent(eventId, "promoter", [
      eventSlot,
      { ...eventSlot, id: secondSlotId, title: "Support" },
    ]);
    await db.query(
      "UPDATE public.performance_slots SET status = 'filled' WHERE id = $1",
      [slotId],
    );
    const editedSlot = { ...eventSlot, title: "Headline", status: "available" };
    const addedSlot = {
      ...eventSlot,
      id: secondApplicationId,
      title: "New support",
    };

    await expect(editEvent(eventId, "band", [editedSlot]))
      .rejects.toThrow("Only promoters can edit events.");
    await expect(editEvent(eventId, "promoter2", [editedSlot]))
      .rejects.toThrow("This event does not belong to you.");

    const updated = await editEvent(eventId, "promoter", [
      editedSlot,
      addedSlot,
    ]);
    expect(updated.rows).toMatchObject([{
      id: eventId,
      title: "Updated show",
      description: "Updated live music",
      location: "Camden",
      ticket_price_pence: 1500,
      capacity: 120,
    }]);
    const slots = await db.query(`
      SELECT id, title, status FROM public.performance_slots
      WHERE event_id = $1 ORDER BY id
    `, [eventId]);
    expect(slots.rows).toEqual([
      { id: slotId, title: "Headline", status: "filled" },
      { id: secondApplicationId, title: "New support", status: "available" },
    ]);

    await expect(editEvent(eventId, "promoter", [addedSlot], {
      title: "Must not partially update",
    })).rejects.toThrow("Filled or cancelled slots cannot be removed.");
    const unchanged = await db.query(`
      SELECT title FROM public.events WHERE id = $1
    `, [eventId]);
    expect(unchanged.rows).toEqual([{ title: "Updated show" }]);
  });

  it("rejects malformed or forged event and slot inputs", async () => {
    await expect(publishEvent(eventId, "promoter", [eventSlot], {
      title: " \t ",
    })).rejects.toThrow("Add an event title.");
    await expect(publishEvent(eventId, "promoter", [eventSlot], {
      capacity: 0,
    })).rejects.toThrow("Event capacity must be positive.");
    await expect(publishEvent(eventId, "promoter", {}))
      .rejects.toThrow("Enter valid performance slots.");
    for (const invalidSlot of [
      { ...eventSlot, status: "filled" },
      { ...eventSlot, startTime: "24:00" },
      { ...eventSlot, startTime: "19:30:30" },
      { ...eventSlot, durationMinutes: 1.5 },
      { ...eventSlot, durationMinutes: 0 },
      { ...eventSlot, title: 123 },
      { ...eventSlot, title: " \t " },
    ]) {
      await expect(publishEvent(eventId, "promoter", [invalidSlot]))
        .rejects.toThrow("Enter valid performance slots.");
    }
    const result = await db.query("SELECT id FROM public.events");
    expect(result.rows).toEqual([]);
  });

  it("stores both unambiguous instants during the London autumn clock change", async () => {
    await publishEvent(eventId, "promoter", [], {
      startsAt: "2027-10-31T01:30:00.000+01:00",
    });
    await publishEvent(secondEventId, "promoter", [], {
      startsAt: "2027-10-31T01:30:00.000+00:00",
    });
    const result = await db.query<{
      event_date: string;
      london_time: string;
      epoch: number;
    }>(`
      SELECT event_date::text AS event_date,
        (starts_at AT TIME ZONE 'Europe/London')::text AS london_time,
        EXTRACT(epoch FROM starts_at)::float8 AS epoch
      FROM public.events ORDER BY starts_at
    `);
    expect(result.rows).toMatchObject([
      { event_date: "2027-10-31", london_time: "2027-10-31 01:30:00" },
      { event_date: "2027-10-31", london_time: "2027-10-31 01:30:00" },
    ]);
    expect(result.rows[1].epoch - result.rows[0].epoch).toBe(3600);
  });

  it("rejects infinite and offset-free event timestamps", async () => {
    await expect(publishEvent(eventId, "promoter", [], {
      startsAt: "infinity",
    })).rejects.toThrow("Enter a valid event date and time.");
    await expect(publishEvent(eventId, "promoter", [], {
      startsAt: "2027-10-31T01:30:00",
    })).rejects.toThrow("Enter a valid event date and time.");
  });

  it("only lets the owner complete an open event after it starts", async () => {
    await insertEvent(eventId, "2000-01-01T19:00:00Z");
    await expect(completeEvent(eventId, "band"))
      .rejects.toThrow("Only promoters can complete events.");
    await expect(completeEvent(eventId, "promoter2"))
      .rejects.toThrow("This event does not belong to you.");
    await expect(completeEvent(secondEventId, "promoter"))
      .rejects.toThrow("Event not found.");
    const completed = await completeEvent(eventId, "promoter");
    expect(completed.rows).toMatchObject([{ status: "completed" }]);
    await expect(completeEvent(eventId, "promoter"))
      .rejects.toThrow("Only open events can be completed.");

    await insertEvent(secondEventId, "2100-01-01T19:00:00Z");
    await expect(completeEvent(secondEventId, "promoter"))
      .rejects.toThrow("An event cannot be completed before it starts.");
  });

  it("preserves confirmed band and venue bookings when completing an event", async () => {
    await insertEvent(eventId, "2000-01-01T19:00:00Z");
    await insertSlot();
    await apply(applicationId, "band");
    await invite(applicationId, "promoter");
    await respond(applicationId, "band", "accept");
    await requestVenue(venueRequestId, eventId, "venue", "promoter");
    await respondToVenue(venueRequestId, "venue", "accept");
    await completeEvent(eventId, "promoter");

    const result = await db.query(`
      SELECT event.status, booking.band_id, venue.venue_id,
        booking.financial_terms
      FROM public.events event
      JOIN public.confirmed_bookings booking ON booking.event_id = event.id
      JOIN public.venue_booking_requests venue
        ON venue.event_id = event.id AND venue.status = 'accepted'
      WHERE event.id = $1
    `, [eventId]);
    expect(result.rows).toEqual([{
      status: "completed",
      band_id: "band",
      venue_id: "venue",
      financial_terms: { type: "fixed_fee", amountPence: 5000 },
    }]);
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
        (id, event_id, slot_id, band_id, band_name, status,
         invited_at, offered_terms)
      VALUES ('44444444-4444-4444-8444-444444444444',
        $1, $2, 'band', 'Band', 'invited', now(),
        '{"type":"no_guarantee"}')
    `, [eventId, slotId]);

    await expect(db.query(`
      INSERT INTO public.gig_applications
        (id, event_id, slot_id, band_id, band_name, status)
      VALUES ('55555555-5555-4555-8555-555555555555',
        $1, $2, 'band', 'Band', 'pending')
    `, [eventId, slotId])).rejects.toThrow();
    await expect(db.query(`
      INSERT INTO public.gig_applications
        (id, event_id, slot_id, band_id, band_name, status,
         invited_at, offered_terms)
      VALUES ('66666666-6666-4666-8666-666666666666',
        $1, $2, 'band2', 'Band 2', 'invited', now(),
        '{"type":"no_guarantee"}')
    `, [eventId, slotId])).rejects.toThrow();
  });

  it("rejects application states without their required timestamps and terms", async () => {
    await insertEvent(eventId);
    await insertSlot();
    await apply(applicationId, "band");

    await expect(db.query(`
      UPDATE public.gig_applications SET status = 'invited'
      WHERE id = $1
    `, [applicationId])).rejects.toThrow(
      "gig_applications_state_valid",
    );
    await expect(db.query(`
      UPDATE public.gig_applications SET status = 'accepted'
      WHERE id = $1
    `, [applicationId])).rejects.toThrow(
      "gig_applications_state_valid",
    );
    await expect(db.query(`
      UPDATE public.gig_applications
      SET offered_terms = '{"type":"no_guarantee"}'
      WHERE id = $1
    `, [applicationId])).rejects.toThrow(
      "gig_applications_state_valid",
    );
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
        (id, event_id, event_title, promoter_name, event_date,
         venue_id, status, responded_at)
      VALUES ('77777777-7777-4777-8777-777777777777',
        $1, 'Show', 'Promoter', '2027-07-15', 'venue', 'accepted', now())
    `, [eventId]);

    await expect(db.query(`
      INSERT INTO public.venue_booking_requests
        (id, event_id, event_title, promoter_name, event_date,
         venue_id, status, responded_at)
      VALUES ('88888888-8888-4888-8888-888888888888',
        $1, 'Show', 'Promoter', '2027-07-15', 'venue', 'accepted', now())
    `, [secondEventId])).rejects.toThrow();
  });

  it("rejects a venue request with a mismatched event date", async () => {
    await insertEvent(eventId);

    await expect(db.query(`
      INSERT INTO public.venue_booking_requests
        (id, event_id, event_title, promoter_name, event_date, venue_id, status)
      VALUES ('77777777-7777-4777-8777-777777777777',
        $1, 'Show', 'Promoter', '2027-07-14', 'venue', 'pending')
    `, [eventId])).rejects.toThrow();
  });

  it("only exposes accepted venue identities in the public projection", async () => {
    await insertEvent(eventId);
    await requestVenue(
      venueRequestId, eventId, "venue", "promoter",
    );

    const readVenues = () => db.query(
      "SELECT * FROM public.accepted_event_venues",
    );
    expect((await readVenues()).rows).toEqual([]);
    await respondToVenue(venueRequestId, "venue", "reject");
    expect((await readVenues()).rows).toEqual([]);

    await requestVenue(
      secondVenueRequestId, eventId, "venue2", "promoter",
    );
    expect((await readVenues()).rows).toEqual([]);
    await respondToVenue(secondVenueRequestId, "venue2", "accept");
    expect((await readVenues()).rows).toEqual([{
      event_id: eventId,
      venue_id: "venue2",
    }]);
    await db.query(
      "UPDATE public.events SET status = 'draft' WHERE id = $1",
      [eventId],
    );
    expect((await readVenues()).rows).toEqual([]);
  });

  it("only lets a venue publish valid, deduplicated availability", async () => {
    await expect(saveVenueAvailability(
      "promoter", true, ["2027-07-15"],
    )).rejects.toThrow("Only venues can manage availability.");
    await expect(saveVenueAvailability(
      "venue", true, ["2027-07-15", null],
    )).rejects.toThrow("Enter valid availability dates.");
    await expect(saveVenueAvailability(
      "venue", true, ["infinity"],
    )).rejects.toThrow("Enter valid availability dates.");
    const saved = await saveVenueAvailability(
      "venue",
      true,
      ["2027-07-15", "2027-07-16", "2027-07-15"],
    );
    expect(saved.rows).toMatchObject([{
      venue_id: "venue",
      calendar_enabled: true,
      available_dates: ["2027-07-15", "2027-07-16"],
    }]);
    const updated = await saveVenueAvailability("venue", false, []);
    expect(updated.rows).toMatchObject([{
      calendar_enabled: false,
      available_dates: [],
    }]);
  });

  it("only lets the owner request an existing venue for an open event", async () => {
    await insertEvent(eventId);
    await expect(requestVenue(
      venueRequestId, eventId, "venue", "band",
    )).rejects.toThrow("Only promoters can request a venue.");
    await expect(requestVenue(
      venueRequestId, eventId, "venue", "promoter2",
    )).rejects.toThrow("This event does not belong to you.");
    await expect(requestVenue(
      venueRequestId, eventId, "missing", "promoter",
    )).rejects.toThrow("Venue not found.");
    await db.query(
      "UPDATE public.events SET status = 'draft' WHERE id = $1",
      [eventId],
    );
    await expect(requestVenue(
      venueRequestId, eventId, "venue", "promoter",
    )).rejects.toThrow("Only open events can request a venue.");
    await db.query(
      "UPDATE public.events SET status = 'open' WHERE id = $1",
      [eventId],
    );
    const requested = await requestVenue(
      venueRequestId, eventId, "venue", "promoter",
    );
    expect(requested.rows).toMatchObject([{
      event_id: eventId,
      event_title: "Show",
      venue_id: "venue",
      promoter_name: "Promoter",
      status: "pending",
    }]);
    await db.query(
      "UPDATE public.user_accounts SET name = 'New name' WHERE id = 'promoter'",
    );
    await db.query(
      "UPDATE public.events SET title = 'New title' WHERE id = $1",
      [eventId],
    );
    const stored = await db.query(`
      SELECT event_title, promoter_name
      FROM public.venue_booking_requests WHERE id = $1
    `, [venueRequestId]);
    expect(stored.rows).toEqual([{
      event_title: "Show",
      promoter_name: "Promoter",
    }]);
    await expect(requestVenue(
      secondVenueRequestId, eventId, "venue2", "promoter",
    )).rejects.toThrow("An active venue request already exists.");
  });

  it("uses the London date for a venue's published calendar", async () => {
    await insertEvent(eventId);
    await saveVenueAvailability("venue", true, ["2027-07-14"]);
    await expect(requestVenue(
      venueRequestId, eventId, "venue", "promoter",
    )).rejects.toThrow(
      "This venue is not available on the event date.",
    );
    await saveVenueAvailability("venue", true, ["2027-07-15"]);
    const requested = await requestVenue(
      venueRequestId, eventId, "venue", "promoter",
    );
    expect(requested.rows).toMatchObject([{ status: "pending" }]);
  });

  it("only allows the requested venue to accept or reject a request", async () => {
    await insertEvent(eventId);
    await requestVenue(venueRequestId, eventId, "venue", "promoter");
    await expect(respondToVenue(venueRequestId, "venue2", "accept"))
      .rejects.toThrow("This request does not belong to your venue.");
    await expect(respondToVenue(venueRequestId, "venue", "invalid"))
      .rejects.toThrow("Choose to accept or reject the request.");
    const rejected = await respondToVenue(
      venueRequestId, "venue", "reject",
    );
    expect(rejected.rows).toMatchObject([{
      status: "rejected",
      responded_at: expect.anything(),
    }]);
    await expect(respondToVenue(venueRequestId, "venue", "accept"))
      .rejects.toThrow("This venue request is no longer pending.");
    await expect(requestVenue(
      secondVenueRequestId, eventId, "venue2", "promoter",
    )).resolves.toMatchObject({ rows: [{ status: "pending" }] });
  });

  it("rechecks availability before accepting but permits rejection", async () => {
    await insertEvent(eventId);
    await requestVenue(venueRequestId, eventId, "venue", "promoter");
    await saveVenueAvailability("venue", true, ["2027-07-14"]);
    await expect(respondToVenue(venueRequestId, "venue", "accept"))
      .rejects.toThrow(
        "This venue is not available on the event date.",
      );
    const pending = await db.query(`
      SELECT status FROM public.venue_booking_requests WHERE id = $1
    `, [venueRequestId]);
    expect(pending.rows).toEqual([{ status: "pending" }]);
    await expect(respondToVenue(venueRequestId, "venue", "reject"))
      .resolves.toMatchObject({ rows: [{ status: "rejected" }] });
  });

  it("prevents accepting competing events on the same London date", async () => {
    await insertEvent(eventId);
    await insertEvent(secondEventId, "2027-07-15T18:00:00Z");
    await requestVenue(venueRequestId, eventId, "venue", "promoter");
    await requestVenue(
      secondVenueRequestId, secondEventId, "venue", "promoter",
    );

    await expect(respondToVenue(venueRequestId, "venue", "accept"))
      .resolves.toMatchObject({ rows: [{ status: "accepted" }] });
    await expect(respondToVenue(secondVenueRequestId, "venue", "accept"))
      .rejects.toThrow("This venue is already booked on the event date.");
    const requests = await db.query(`
      SELECT status FROM public.venue_booking_requests ORDER BY id
    `);
    expect(requests.rows).toEqual([
      { status: "accepted" },
      { status: "pending" },
    ]);
    await insertEvent(
      "99999999-9999-4999-8999-999999999999",
      "2027-07-15T20:00:00Z",
    );
    await expect(requestVenue(
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      "99999999-9999-4999-8999-999999999999",
      "venue",
      "promoter",
    )).rejects.toThrow(
      "This venue is already booked on the event date.",
    );
  });

  it("rejects responses when the event is no longer open", async () => {
    await insertEvent(eventId);
    await requestVenue(venueRequestId, eventId, "venue", "promoter");
    await db.query(
      "UPDATE public.events SET status = 'cancelled' WHERE id = $1",
      [eventId],
    );
    await expect(respondToVenue(venueRequestId, "venue", "reject"))
      .rejects.toThrow("Only open events can be booked.");
  });

  it("finds a venue accepted after a band booking without changing the booking", async () => {
    await insertEvent(eventId);
    await insertSlot();
    await apply(applicationId, "band");
    await invite(applicationId, "promoter");
    await respond(applicationId, "band", "accept");
    await requestVenue(venueRequestId, eventId, "venue", "promoter");
    await respondToVenue(venueRequestId, "venue", "accept");

    const result = await db.query(`
      SELECT booking.financial_terms, venue.venue_id
      FROM public.confirmed_bookings booking
      LEFT JOIN public.venue_booking_requests venue
        ON venue.event_id = booking.event_id
        AND venue.status = 'accepted'
      WHERE booking.application_id = $1
    `, [applicationId]);
    expect(result.rows).toEqual([{
      financial_terms: { type: "fixed_fee", amountPence: 5000 },
      venue_id: "venue",
    }]);
  });

  it("finds a venue accepted before a band booking", async () => {
    await insertEvent(eventId);
    await insertSlot();
    await requestVenue(venueRequestId, eventId, "venue", "promoter");
    await respondToVenue(venueRequestId, "venue", "accept");
    await apply(applicationId, "band");
    await invite(applicationId, "promoter");
    await respond(applicationId, "band", "accept");

    const result = await db.query(`
      SELECT venue.venue_id FROM public.confirmed_bookings booking
      JOIN public.venue_booking_requests venue
        ON venue.event_id = booking.event_id
        AND venue.status = 'accepted'
      WHERE booking.application_id = $1
    `, [applicationId]);
    expect(result.rows).toEqual([{ venue_id: "venue" }]);
  });

  it("rejects venue request states without a response timestamp", async () => {
    await insertEvent(eventId);
    await db.query(`
      INSERT INTO public.venue_booking_requests
        (id, event_id, event_title, promoter_name, event_date, venue_id, status)
      VALUES ($1, $2, 'Show', 'Promoter', '2027-07-15', 'venue', 'pending')
    `, [venueRequestId, eventId]);
    await expect(db.query(`
      UPDATE public.venue_booking_requests SET status = 'accepted'
      WHERE id = $1
    `, [venueRequestId])).rejects.toThrow(
      "venue_booking_requests_state_valid",
    );
    await expect(db.query(`
      UPDATE public.venue_booking_requests SET responded_at = now()
      WHERE id = $1
    `, [venueRequestId])).rejects.toThrow(
      "venue_booking_requests_state_valid",
    );
  });

  it("allows only a band to apply once to an available slot", async () => {
    await insertEvent(eventId);
    await insertSlot();

    await expect(apply(applicationId, "promoter"))
      .rejects.toThrow("Only bands can apply for gigs.");
    const result = await apply(applicationId, "band");

    expect(result.rows).toMatchObject([{
      event_id: eventId,
      slot_id: slotId,
      band_id: "band",
      band_name: "Band",
      message: "We would love to play.",
      status: "pending",
    }]);
    await db.query(
      "UPDATE public.user_accounts SET name = 'New name' WHERE id = 'band'",
    );
    const stored = await db.query(`
      SELECT band_name FROM public.gig_applications WHERE id = $1
    `, [applicationId]);
    expect(stored.rows).toEqual([{ band_name: "Band" }]);
    await expect(apply(secondApplicationId, "band"))
      .rejects.toThrow("You have already applied for this slot.");
  });

  it("rejects applications when the event or slot is unavailable", async () => {
    await insertEvent(eventId);
    await insertSlot();
    await db.query(
      "UPDATE public.events SET status = 'draft' WHERE id = $1",
      [eventId],
    );
    await expect(apply(applicationId, "band"))
      .rejects.toThrow("This performance slot is not available.");
    await db.query(
      "UPDATE public.events SET status = 'open' WHERE id = $1",
      [eventId],
    );
    await db.query(
      "UPDATE public.performance_slots SET status = 'cancelled' WHERE id = $1",
      [slotId],
    );
    await expect(apply(applicationId, "band"))
      .rejects.toThrow("This performance slot is not available.");
  });

  it("restricts invitations to the event owner and one band per slot", async () => {
    await insertEvent(eventId);
    await insertSlot();
    await apply(applicationId, "band");
    await apply(secondApplicationId, "band2");

    await expect(invite(applicationId, "band2"))
      .rejects.toThrow("This application does not belong to your events.");
    await expect(invite(applicationId, "missing"))
      .rejects.toThrow("This application does not belong to your events.");
    await expect(invite(applicationId, "promoter2"))
      .rejects.toThrow("This application does not belong to your events.");
    const result = await invite(applicationId, "promoter");

    expect(result.rows).toMatchObject([{
      status: "invited",
      offered_terms: { type: "fixed_fee", amountPence: 5000 },
    }]);
    await expect(invite(secondApplicationId, "promoter"))
      .rejects.toThrow("An invitation is already pending for this slot.");
  });

  it("rejects changed terms while an invitation is active", async () => {
    await insertEvent(eventId);
    await insertSlot();
    await apply(applicationId, "band");
    await invite(applicationId, "promoter");

    await expect(db.query(`
      UPDATE public.performance_slots SET financial_terms =
        '{"type":"no_guarantee"}' WHERE id = $1
    `, [slotId])).rejects.toThrow(
      "Financial terms cannot change while an invitation is active.",
    );
  });

  it("confirms only the invited band and records the offered terms", async () => {
    await insertEvent(eventId);
    await insertSlot();
    await apply(applicationId, "band");
    await invite(applicationId, "promoter");

    await expect(respond(applicationId, "band2", "accept"))
      .rejects.toThrow("This invitation does not belong to your band.");
    await expect(respond(applicationId, "band", "invalid"))
      .rejects.toThrow("Choose to accept or decline the invitation.");
    const result = await respond(applicationId, "band", "accept");

    expect(result.rows).toMatchObject([{ status: "accepted" }]);
    const booking = await db.query(`
      SELECT application_id, event_id, slot_id, band_id,
        promoter_id, financial_terms
      FROM public.confirmed_bookings
    `);
    expect(booking.rows).toEqual([{
      application_id: applicationId,
      event_id: eventId,
      slot_id: slotId,
      band_id: "band",
      promoter_id: "promoter",
      financial_terms: { type: "fixed_fee", amountPence: 5000 },
    }]);
    const slot = await db.query(`
      SELECT status FROM public.performance_slots WHERE id = $1
    `, [slotId]);
    expect(slot.rows).toEqual([{ status: "filled" }]);
    await expect(respond(applicationId, "band", "accept"))
      .rejects.toThrow("This invitation is no longer active.");
    await expect(db.query(`
      UPDATE public.confirmed_bookings SET financial_terms =
        '{"type":"no_guarantee"}' WHERE application_id = $1
    `, [applicationId])).rejects.toThrow(
      "Confirmed bookings cannot be changed.",
    );
  });

  it("releases a declined invitation for another band", async () => {
    await insertEvent(eventId);
    await insertSlot();
    await apply(applicationId, "band");
    await apply(secondApplicationId, "band2");
    await invite(applicationId, "promoter");

    const result = await respond(applicationId, "band", "decline");
    expect(result.rows).toMatchObject([{ status: "declined" }]);
    await db.query(`
      UPDATE public.performance_slots SET financial_terms =
        '{"type":"no_guarantee"}' WHERE id = $1
    `, [slotId]);
    await expect(invite(secondApplicationId, "promoter"))
      .resolves.toMatchObject({
        rows: [{
          status: "invited",
          offered_terms: { type: "no_guarantee" },
        }],
      });
    const booking = await db.query(
      "SELECT id FROM public.confirmed_bookings",
    );
    expect(booking.rows).toEqual([]);
  });

  it("declines selected pending applications atomically", async () => {
    await insertEvent(eventId);
    await insertSlot();
    await apply(applicationId, "band");
    await apply(secondApplicationId, "band2");

    await expect(decline([applicationId], "band"))
      .rejects.toThrow("Only promoters can manage applications.");
    await expect(decline([
      applicationId,
      "99999999-9999-4999-8999-999999999999",
    ], "promoter")).rejects.toThrow(
      "One or more applications cannot be declined.",
    );
    const before = await db.query(`
      SELECT status FROM public.gig_applications
      WHERE id = $1
    `, [applicationId]);
    expect(before.rows).toEqual([{ status: "pending" }]);

    const result = await decline([
      applicationId,
      secondApplicationId,
      applicationId,
    ], "promoter");
    expect(result.rows).toHaveLength(2);
    expect(result.rows).toMatchObject([
      { status: "declined" },
      { status: "declined" },
    ]);
    expect(result.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: applicationId }),
        expect.objectContaining({ id: secondApplicationId }),
      ]),
    );
  });

  it("does not partially decline an invitation with pending applications", async () => {
    await insertEvent(eventId);
    await insertSlot();
    await apply(applicationId, "band");
    await apply(secondApplicationId, "band2");
    await invite(applicationId, "promoter");

    await expect(decline([
      applicationId,
      secondApplicationId,
    ], "promoter")).rejects.toThrow(
      "One or more applications cannot be declined.",
    );
    const pending = await db.query(`
      SELECT status FROM public.gig_applications WHERE id = $1
    `, [secondApplicationId]);
    expect(pending.rows).toEqual([{ status: "pending" }]);
  });

  it("does not decline another promoter's applications in a batch", async () => {
    await insertEvent(eventId);
    await insertSlot();
    await apply(applicationId, "band");
    await insertEvent(secondEventId);
    await db.query(
      "UPDATE public.events SET promoter_id = 'promoter2' WHERE id = $1",
      [secondEventId],
    );
    const anotherSlotId = "66666666-6666-4666-8666-666666666666";
    await db.query(`
      INSERT INTO public.performance_slots
        (id, event_id, title, genre, start_time,
         duration_minutes, financial_terms, status)
      VALUES ($1, $2, 'Closing', 'Soul', '20:30', 45,
        '{"type":"no_guarantee"}', 'available')
    `, [anotherSlotId, secondEventId]);
    await db.query(`
      SELECT * FROM public.apply_to_slot($1, $2, $3, $4::json)
    `, [secondApplicationId, anotherSlotId, "", session("band2")]);

    await expect(decline([
      applicationId,
      secondApplicationId,
    ], "promoter")).rejects.toThrow(
      "One or more applications cannot be declined.",
    );
    const result = await db.query(`
      SELECT status FROM public.gig_applications
      WHERE id = ANY($1::uuid[]) ORDER BY id
    `, [[applicationId, secondApplicationId]]);
    expect(result.rows).toEqual([
      { status: "pending" },
      { status: "pending" },
    ]);
  });

  it("rejects missing or untrusted session information", async () => {
    await insertEvent(eventId);
    await insertSlot();

    await expect(db.query(`
      SELECT * FROM public.apply_to_slot($1, $2, '', NULL)
    `, [applicationId, slotId])).rejects.toThrow(
      "Only bands can apply for gigs.",
    );
    await expect(db.query(`
      SELECT * FROM public.apply_to_slot($1, $2, '', $3::json)
    `, [applicationId, slotId, JSON.stringify({
      "x-hasura-user-id": "band",
      "x-hasura-role": "anonymous",
    })])).rejects.toThrow("Only bands can apply for gigs.");
  });

  it("leaves an invitation unchanged if the event closes before acceptance", async () => {
    await insertEvent(eventId);
    await insertSlot();
    await apply(applicationId, "band");
    await invite(applicationId, "promoter");
    await db.query(
      "UPDATE public.events SET status = 'cancelled' WHERE id = $1",
      [eventId],
    );

    await expect(respond(applicationId, "band", "accept"))
      .rejects.toThrow("This performance slot is not available.");
    const result = await db.query(`
      SELECT status FROM public.gig_applications WHERE id = $1
    `, [applicationId]);
    expect(result.rows).toEqual([{ status: "invited" }]);
    const booking = await db.query(
      "SELECT id FROM public.confirmed_bookings",
    );
    expect(booking.rows).toEqual([]);
  });

  it("matches the draft metadata columns and function signatures", async () => {
    const content = await readFile(
      "hasura/drafts/003_events_and_bookings/metadata.json",
      "utf8",
    );
    const metadata = JSON.parse(content) as {
      tables: {
        table: { name: string };
        select_permissions: { permission: { columns: string[] } }[];
      }[];
      functions: { function: { name: string } }[];
    };
    for (const entry of metadata.tables) {
      const columns = await db.query<{ column_name: string }>(`
        SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = $1
      `, [entry.table.name]);
      const names = columns.rows.map((row) => row.column_name);
      expect(names.length).toBeGreaterThan(0);
      for (const permission of entry.select_permissions) {
        expect(names).toEqual(expect.arrayContaining(permission.permission.columns));
      }
    }

    const functions = await db.query<{
      name: string;
      return_table: string;
      returns_set: boolean;
      volatility: string;
      has_session: boolean;
    }>(`
      SELECT p.proname AS name, t.typname AS return_table,
        p.proretset AS returns_set, p.provolatile AS volatility,
        position('hasura_session json' in pg_get_function_arguments(p.oid)) > 0
          AS has_session
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      JOIN pg_type t ON t.oid = p.prorettype
      WHERE n.nspname = 'public' AND p.proname = ANY($1::text[])
      ORDER BY p.proname
    `, [metadata.functions.map((entry) => entry.function.name)]);
    const returns: Record<string, string> = {
      apply_to_slot: "gig_applications",
      complete_event: "events",
      decline_applications: "gig_applications",
      edit_event: "events",
      invite_application: "gig_applications",
      publish_event: "events",
      request_venue: "venue_booking_requests",
      respond_to_invitation: "gig_applications",
      respond_to_venue_request: "venue_booking_requests",
      save_venue_availability: "venue_availability",
    };
    expect(functions.rows).toEqual(
      Object.entries(returns).map(([name, return_table]) => ({
        name,
        return_table,
        returns_set: true,
        volatility: "v",
        has_session: true,
      })),
    );
  });

  it("rolls back and reapplies the booking draft without removing core events", async () => {
    const down = await readFile(
      "hasura/drafts/003_events_and_bookings/down.sql",
      "utf8",
    );
    await db.exec(down);
    const removed = await db.query(`
      SELECT to_regclass('public.events') AS events,
        to_regprocedure(
          'public.respond_to_invitation(uuid,text,json)'
        ) AS response_function
    `);
    expect(removed.rows).toEqual([{
      events: "events",
      response_function: null,
    }]);

    const up = await readFile(
      "hasura/drafts/003_events_and_bookings/up.sql",
      "utf8",
    );
    await db.exec(up);
    const recreated = await db.query(`
      SELECT to_regclass('public.events') IS NOT NULL AS exists
    `);
    expect(recreated.rows).toEqual([{ exists: true }]);
  });
});
