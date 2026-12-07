// @vitest-environment node
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const db = new PGlite();
const eventId = "11111111-1111-4111-8111-111111111111";
const slotId = "22222222-2222-4222-8222-222222222222";
const applicationId = "33333333-3333-4333-8333-333333333333";
const bookingId = "44444444-4444-4444-8444-444444444444";
const requestId = "55555555-5555-4555-8555-555555555555";

function session(userId: string, role = "user") {
  return JSON.stringify({
    "x-hasura-user-id": userId,
    "x-hasura-role": role,
  });
}

async function submit(
  actor: string,
  reviewee: string,
  options: {
    booking?: string;
    ratings?: (number | null)[];
    feedback?: string | null;
    role?: string;
  } = {},
) {
  const ratings = options.ratings ?? [5, 4, 3, 2, 1, 5];
  return db.query(`
    SELECT * FROM public.submit_review(
      $1, $2, $3, $4, $5, $6, $7, $8, $9, $10::json
    )
  `, [
    options.booking ?? bookingId, reviewee, ...ratings,
    options.feedback === undefined ? " Great show. " : options.feedback,
    session(actor, options.role),
  ]);
}

describe("active review database rules", () => {
  beforeAll(async () => {
    for (const path of [
      "hasura/migrations/default/001_accounts_and_profiles/up.sql",
      "hasura/migrations/default/1796574701235_events_and_performance_slots/up.sql",
      "hasura/migrations/default/1796590000000_applications_and_bookings/up.sql",
      "hasura/migrations/default/1796600000000_venue_availability_and_bookings/up.sql",
      "hasura/migrations/default/1796610000000_reviews_and_event_history/up.sql",
    ]) {
      await db.exec(await readFile(path, "utf8"));
    }
  }, 30_000);

  beforeEach(async () => {
    await db.exec(`
      TRUNCATE public.user_accounts CASCADE;
      INSERT INTO public.user_accounts (id, email, name, account_type)
      VALUES ('promoter', 'p@example.test', 'Promoter', 'promoter'),
        ('band', 'b@example.test', 'Band', 'band'),
        ('other-band', 'b2@example.test', 'Other Band', 'band'),
        ('venue', 'v@example.test', 'Venue', 'venue'),
        ('other-venue', 'v2@example.test', 'Other Venue', 'venue');
      INSERT INTO public.profiles (id, account_type, name, contact_email)
        SELECT id, account_type, name, email FROM public.user_accounts;
      INSERT INTO public.promoter_profiles (profile_id) VALUES ('promoter');
      INSERT INTO public.band_profiles (profile_id) VALUES ('band'), ('other-band');
      INSERT INTO public.venue_profiles (profile_id) VALUES ('venue'), ('other-venue');
      INSERT INTO public.events
        (id, promoter_id, title, description, starts_at, location,
         ticket_price_pence, capacity, status)
        VALUES ('${eventId}', 'promoter', 'Show', 'Live',
          '2000-01-01T19:00:00Z', 'London', 0, 100, 'completed');
      INSERT INTO public.performance_slots
        (id, event_id, title, genre, start_time, duration_minutes,
         financial_terms, status)
        VALUES ('${slotId}', '${eventId}', 'Opening', 'Soul', '19:30', 45,
          '{"type":"no_guarantee"}', 'filled');
      INSERT INTO public.gig_applications
        (id, event_id, slot_id, band_id, band_name, status,
         invited_at, responded_at, offered_terms)
        VALUES ('${applicationId}', '${eventId}', '${slotId}', 'band',
          'Band', 'accepted', now(), now(), '{"type":"no_guarantee"}');
      INSERT INTO public.confirmed_bookings
        (id, application_id, event_id, event_title, slot_id, slot_title,
         promoter_id, band_id, band_name, starts_at, financial_terms)
        VALUES ('${bookingId}', '${applicationId}', '${eventId}', 'Show',
          '${slotId}', 'Opening', 'promoter', 'band', 'Band',
          '2000-01-01T19:00:00Z', '{"type":"no_guarantee"}');
    `);
  });

  afterAll(async () => {
    await db.close();
  });

  async function addVenue(status: "accepted" | "rejected") {
    await db.query(`
      INSERT INTO public.venue_booking_requests
        (id, event_id, event_title, promoter_name, event_date, venue_id,
         status, responded_at)
      VALUES ($1, $2, 'Show', 'Promoter', '2000-01-01', 'venue', $3, now())
    `, [requestId, eventId, status]);
  }

  async function submitVenueReview(actor: string, reviewee: string, selectedEvent = eventId) {
    return db.query(`SELECT * FROM public.submit_venue_review(
      $1, $2, 5, 4, 3, 2, 1, 5, 'Good event', $3::json
    )`, [selectedEvent, reviewee, session(actor)]);
  }

  it("allows reciprocal promoter–venue reviews once per event without a band booking", async () => {
    await addVenue("accepted");
    await db.exec("TRUNCATE public.confirmed_bookings CASCADE");
    const result = await submitVenueReview("promoter", "venue");
    expect(result.rows).toMatchObject([{ event_id: eventId, booking_id: null,
      reviewer_id: "promoter", reviewee_id: "venue" }]);
    await expect(submitVenueReview("promoter", "venue")).rejects.toThrow();
    await expect(submitVenueReview("venue", "promoter")).resolves.toBeDefined();
    await expect(submitVenueReview("band", "promoter")).rejects.toThrow();
    await expect(submitVenueReview("promoter", "other-venue")).rejects.toThrow();
  });

  it("requires an accepted venue and a completed past event for venue-only reviews", async () => {
    await addVenue("rejected");
    await expect(submitVenueReview("promoter", "venue")).rejects.toThrow("venue");
    await db.query("DELETE FROM public.venue_booking_requests WHERE id = $1", [requestId]);
    await addVenue("accepted");
    await db.query("UPDATE public.events SET status = 'open' WHERE id = $1", [eventId]);
    await expect(submitVenueReview("promoter", "venue")).rejects.toThrow("completed");
    await db.query("DELETE FROM public.venue_booking_requests WHERE id = $1", [requestId]);
    await db.query("UPDATE public.events SET status = 'completed', starts_at = '2100-01-01' WHERE id = $1", [eventId]);
    await db.query(`INSERT INTO public.venue_booking_requests
      (id, event_id, event_title, promoter_name, event_date, venue_id, status, responded_at)
      VALUES ($1, $2, 'Show', 'Promoter', '2100-01-01', 'venue', 'accepted', now())`, [requestId, eventId]);
    await expect(submitVenueReview("promoter", "venue")).rejects.toThrow("completed");
  });

  it("prevents a second promoter–venue review through a band booking", async () => {
    await addVenue("accepted");
    await submitVenueReview("promoter", "venue");
    await expect(submit("promoter", "venue")).rejects.toThrow();
    await submit("venue", "promoter");
    await expect(submitVenueReview("venue", "promoter")).rejects.toThrow();
  });

  it("validates ratings, feedback and session for venue-only reviews", async () => {
    await addVenue("accepted");
    const sql = `SELECT * FROM public.submit_venue_review(
      $1, 'venue', $2, 4, 3, 2, 1, 5, $3, $4::json
    )`;
    await expect(db.query(sql, [eventId, 0, "Good", session("promoter")])).rejects.toThrow("Ratings");
    await expect(db.query(sql, [eventId, 5, "  ", session("promoter")])).rejects.toThrow("feedback");
    await expect(db.query(sql, [eventId, 5, "Good", session("promoter", "anonymous")]))
      .rejects.toThrow("Sign in");
  });

  it("allows reciprocal band and promoter reviews and calculates reputation", async () => {
    const result = await submit("band", "promoter");
    expect(result.rows).toMatchObject([{
      booking_id: bookingId,
      reviewer_id: "band",
      reviewee_id: "promoter",
      feedback: "Great show.",
    }]);
    await submit("promoter", "band", { ratings: [5, 5, 5, 5, 5, 5] });
    const reputation = await db.query(`
      SELECT profile_id, review_count, average::float8
      FROM public.review_reputation ORDER BY profile_id
    `);
    expect(reputation.rows).toEqual([
      { profile_id: "band", review_count: 1, average: 5 },
      { profile_id: "promoter", review_count: 1, average: 3.3 },
    ]);
  });

  it("calculates averages across reviews instead of storing editable reputation", async () => {
    await addVenue("accepted");
    await submit("band", "promoter", { ratings: [5, 5, 5, 5, 5, 5] });
    await submit("venue", "promoter", { ratings: [2, 2, 2, 2, 2, 2] });
    const result = await db.query(`
      SELECT review_count, average::float8
      FROM public.review_reputation WHERE profile_id = 'promoter'
    `);
    expect(result.rows).toEqual([{ review_count: 2, average: 3.5 }]);
  });

  it("allows venue reviews only with an accepted venue booking", async () => {
    await addVenue("rejected");
    await expect(submit("venue", "band")).rejects.toThrow();
    await expect(submit("band", "venue")).rejects.toThrow();
    await db.query("DELETE FROM public.venue_booking_requests WHERE id = $1", [requestId]);
    await addVenue("accepted");
    for (const [actor, target] of [
      ["band", "venue"], ["venue", "band"],
      ["promoter", "venue"], ["venue", "promoter"],
    ]) {
      await expect(submit(actor, target)).resolves.toBeDefined();
    }
  });

  it("rejects unrelated participants, self-reviews and untrusted sessions", async () => {
    await addVenue("accepted");
    for (const [actor, target] of [
      ["other-band", "promoter"], ["band", "other-band"],
      ["other-venue", "band"], ["band", "other-venue"],
      ["band", "band"],
    ]) {
      await expect(submit(actor, target)).rejects.toThrow();
    }
    await expect(submit("band", "promoter", { role: "anonymous" }))
      .rejects.toThrow();
  });

  it("requires a confirmed booking and a completed past event", async () => {
    await expect(submit("band", "promoter", { booking: requestId }))
      .rejects.toThrow();
    await db.query("UPDATE public.events SET status = 'open' WHERE id = $1", [eventId]);
    await expect(submit("band", "promoter")).rejects.toThrow();
    await db.query(
      "UPDATE public.events SET status = 'completed', starts_at = '2100-01-01' WHERE id = $1",
      [eventId],
    );
    await expect(submit("band", "promoter")).rejects.toThrow();
  });

  it("rejects invalid ratings, blank feedback and duplicate reviews", async () => {
    for (let index = 0; index < 6; index += 1) {
      for (const invalid of [0, 6, null]) {
        const ratings: (number | null)[] = [5, 4, 3, 2, 1, 5];
        ratings[index] = invalid;
        await expect(submit("band", "promoter", { ratings })).rejects.toThrow();
      }
    }
    for (const feedback of [" \t\n ", null]) {
      await expect(submit("band", "promoter", { feedback })).rejects.toThrow();
    }
    await submit("band", "promoter");
    await expect(submit("band", "promoter")).rejects.toThrow();
    const rows = await db.query("SELECT id FROM public.reviews");
    expect(rows.rows).toHaveLength(1);
  });

  it("prevents changing or deleting submitted reviews", async () => {
    await submit("band", "promoter");
    await expect(db.query("UPDATE public.reviews SET feedback = 'Edited'"))
      .rejects.toThrow();
    await expect(db.query("DELETE FROM public.reviews")).rejects.toThrow();
  });

  it("can roll back reviews without removing the booking schema", async () => {
    const down = await readFile(
      "hasura/migrations/default/1796610000000_reviews_and_event_history/down.sql",
      "utf8",
    );
    const up = await readFile(
      "hasura/migrations/default/1796610000000_reviews_and_event_history/up.sql",
      "utf8",
    );
    await db.exec(down);
    try {
    const result = await db.query<{ reviews: string | null; bookings: string | null }>(`
      SELECT to_regclass('public.reviews')::text AS reviews,
        to_regclass('public.confirmed_bookings')::text AS bookings
    `);
    expect(result.rows).toEqual([{ reviews: null, bookings: "confirmed_bookings" }]);
    } finally {
    await db.exec(up);
    }
  });
});
