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

function session(userId: string, role = "user") {
  return JSON.stringify({
    "x-hasura-user-id": userId,
    "x-hasura-role": role,
  });
}

async function apply(id: string, bandId: string, requestedSlotId = slotId) {
  return db.query(`
    SELECT * FROM public.apply_to_slot($1, $2, $3, $4::json)
  `, [id, requestedSlotId, " We would love to play. ", session(bandId)]);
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

describe("active application and booking schema", () => {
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
    await db.exec(accounts);
    await db.exec(events);
    await db.exec(applications);
  }, 30_000);

  beforeEach(async () => {
    await db.exec(`
      TRUNCATE public.user_accounts CASCADE;
      INSERT INTO public.user_accounts
        (id, email, name, account_type)
      VALUES
        ('promoter', 'p@example.test', 'Promoter', 'promoter'),
        ('other-promoter', 'p2@example.test', 'Other promoter', 'promoter'),
        ('band', 'b@example.test', 'Band', 'band'),
        ('other-band', 'b2@example.test', 'Other band', 'band');
      INSERT INTO public.profiles
        (id, account_type, name, contact_email)
      SELECT id, account_type, name, email FROM public.user_accounts;
      INSERT INTO public.promoter_profiles (profile_id)
        VALUES ('promoter'), ('other-promoter');
      INSERT INTO public.band_profiles (profile_id)
        VALUES ('band'), ('other-band');
    `);
    await db.query(`
      INSERT INTO public.events (
        id, promoter_id, title, description, starts_at, location,
        ticket_price_pence, capacity, status
      ) VALUES
        ($1, 'promoter', 'Show', 'Live',
          '2027-07-14T19:00:00Z', 'London', 1200, 100, 'open'),
        ($2, 'promoter', 'Second show', 'Live',
          '2027-07-15T19:00:00Z', 'London', 1200, 100, 'open')
    `, [eventId, secondEventId]);
    await db.query(`
      INSERT INTO public.performance_slots
        (id, event_id, title, genre, start_time,
         duration_minutes, financial_terms, status)
      VALUES
        ($1, $2, 'Opening', 'Soul', '19:30', 45,
          '{"type":"fixed_fee","amountPence":5000}', 'available'),
        ($3, $4, 'Headline', 'Jazz', '20:30', 60,
          '{"type":"no_guarantee"}', 'available')
    `, [slotId, eventId, secondSlotId, secondEventId]);
  });

  afterAll(async () => {
    await db.close();
  });

  it("creates an application linked to the signed-in band, event and slot", async () => {
    const result = await apply(applicationId, "band");
    expect(result.rows).toMatchObject([{
      id: applicationId,
      event_id: eventId,
      slot_id: slotId,
      band_id: "band",
      band_name: "Band",
      message: "We would love to play.",
      status: "pending",
    }]);
  });

  it("rejects non-band, unauthenticated and missing-slot applications", async () => {
    await expect(apply(applicationId, "promoter"))
      .rejects.toThrow("Only bands can apply for gigs.");
    await expect(db.query(`
      SELECT * FROM public.apply_to_slot($1, $2, '', NULL)
    `, [applicationId, slotId]))
      .rejects.toThrow("Only bands can apply for gigs.");
    await expect(db.query(`
      SELECT * FROM public.apply_to_slot($1, $2, '', $3::json)
    `, [applicationId, slotId, session("band", "anonymous")]))
      .rejects.toThrow("Only bands can apply for gigs.");
    await expect(apply(
      applicationId,
      "band",
      "99999999-9999-4999-8999-999999999999",
    ))
      .rejects.toThrow("This performance slot is not available.");
  });

  it("rejects applications to closed events and filled slots", async () => {
    await db.query(
      "UPDATE public.events SET status = 'cancelled' WHERE id = $1",
      [eventId],
    );
    await expect(apply(applicationId, "band"))
      .rejects.toThrow("This performance slot is not available.");
    await db.query(
      "UPDATE public.events SET status = 'open' WHERE id = $1",
      [eventId],
    );
    await db.query(
      "UPDATE public.performance_slots SET status = 'filled' WHERE id = $1",
      [slotId],
    );
    await expect(apply(applicationId, "band"))
      .rejects.toThrow("This performance slot is not available.");
  });

  it("prevents duplicate applications while allowing other bands", async () => {
    await apply(applicationId, "band");
    await expect(apply(secondApplicationId, "band"))
      .rejects.toThrow("You have already applied for this slot.");
    await expect(apply(secondApplicationId, "other-band"))
      .resolves.toMatchObject({ rows: [{ band_id: "other-band" }] });
  });

  it("enforces the event-slot relationship at the database boundary", async () => {
    await expect(db.query(`
      INSERT INTO public.gig_applications
        (id, event_id, slot_id, band_id, band_name, status)
      VALUES ($1, $2, $3, 'band', 'Band', 'pending')
    `, [applicationId, eventId, secondSlotId])).rejects.toThrow();
  });

  it("allows only the event promoter to invite one pending application per slot", async () => {
    await apply(applicationId, "band");
    await apply(secondApplicationId, "other-band");
    await expect(invite(applicationId, "other-promoter"))
      .rejects.toThrow("This application does not belong to your events.");

    const invitation = await invite(applicationId, "promoter");
    expect(invitation.rows).toMatchObject([{
      status: "invited",
      offered_terms: { type: "fixed_fee", amountPence: 5000 },
    }]);
    await expect(invite(secondApplicationId, "promoter"))
      .rejects.toThrow("An invitation is already pending for this slot.");
  });

  it("acceptance atomically confirms the booking and fills the slot", async () => {
    await apply(applicationId, "band");
    await invite(applicationId, "promoter");

    const accepted = await respond(applicationId, "band", "accept");
    expect(accepted.rows).toMatchObject([{
      status: "accepted",
      band_id: "band",
    }]);
    const [booking] = (await db.query(`
      SELECT application_id, event_id, slot_id, band_id, promoter_id,
        event_title, slot_title, financial_terms
      FROM public.confirmed_bookings
    `)).rows;
    expect(booking).toEqual({
      application_id: applicationId,
      event_id: eventId,
      slot_id: slotId,
      band_id: "band",
      promoter_id: "promoter",
      event_title: "Show",
      slot_title: "Opening",
      financial_terms: { type: "fixed_fee", amountPence: 5000 },
    });
    expect((await db.query(
      "SELECT status FROM public.performance_slots WHERE id = $1",
      [slotId],
    )).rows).toEqual([{ status: "filled" }]);
  });

  it("permits only the invited band to respond and rejects invalid transitions", async () => {
    await apply(applicationId, "band");
    await expect(respond(applicationId, "band", "accept"))
      .rejects.toThrow("This invitation is no longer active.");
    await invite(applicationId, "promoter");
    await expect(respond(applicationId, "other-band", "accept"))
      .rejects.toThrow("This invitation does not belong to your band.");
    await expect(respond(applicationId, "band", "maybe"))
      .rejects.toThrow("Choose to accept or decline the invitation.");
    await respond(applicationId, "band", "decline");
    await expect(respond(applicationId, "band", "accept"))
      .rejects.toThrow("This invitation is no longer active.");
    expect((await db.query(
      "SELECT id FROM public.confirmed_bookings",
    )).rows).toEqual([]);
  });

  it("releases a slot for another invitation after a band declines", async () => {
    await apply(applicationId, "band");
    await apply(secondApplicationId, "other-band");
    await invite(applicationId, "promoter");
    await respond(applicationId, "band", "decline");
    await expect(invite(secondApplicationId, "promoter"))
      .resolves.toMatchObject({ rows: [{ status: "invited" }] });
  });

  it("lets only the event promoter decline pending applications atomically", async () => {
    await apply(applicationId, "band");
    await db.query(
      "UPDATE public.events SET promoter_id = 'other-promoter' WHERE id = $1",
      [secondEventId],
    );
    await apply(secondApplicationId, "other-band", secondSlotId);

    await expect(decline([applicationId], "band"))
      .rejects.toThrow("Only promoters can manage applications.");
    await expect(decline([applicationId], "other-promoter"))
      .rejects.toThrow("One or more applications cannot be declined.");
    await expect(decline(
      [applicationId, secondApplicationId],
      "promoter",
    )).rejects.toThrow("One or more applications cannot be declined.");
    expect((await db.query(`
      SELECT status FROM public.gig_applications ORDER BY id
    `)).rows).toEqual([{ status: "pending" }, { status: "pending" }]);

    await expect(decline([secondApplicationId], "other-promoter"))
      .resolves.toMatchObject({ rows: [{ status: "declined" }] });
    await expect(decline([applicationId], "promoter"))
      .resolves.toMatchObject({ rows: [{ status: "declined" }] });
    await expect(decline([applicationId], "promoter"))
      .rejects.toThrow("One or more applications cannot be declined.");
  });

  it("rejects acceptance after an event closes without creating a booking", async () => {
    await apply(applicationId, "band");
    await invite(applicationId, "promoter");
    await db.query(
      "UPDATE public.events SET status = 'cancelled' WHERE id = $1",
      [eventId],
    );
    await expect(respond(applicationId, "band", "accept"))
      .rejects.toThrow("This performance slot is not available.");
    expect((await db.query(
      "SELECT status FROM public.gig_applications WHERE id = $1",
      [applicationId],
    )).rows).toEqual([{ status: "invited" }]);
    expect((await db.query(
      "SELECT id FROM public.confirmed_bookings",
    )).rows).toEqual([]);
  });

  it("protects accepted booking snapshots and invited financial terms", async () => {
    await apply(applicationId, "band");
    await invite(applicationId, "promoter");
    await expect(db.query(`
      UPDATE public.performance_slots
      SET financial_terms = '{"type":"no_guarantee"}'
      WHERE id = $1
    `, [slotId])).rejects.toThrow(
      "Financial terms cannot change while an invitation is active.",
    );
    await respond(applicationId, "band", "accept");
    await expect(db.query(`
      UPDATE public.confirmed_bookings SET event_title = 'Changed'
      WHERE application_id = $1
    `, [applicationId])).rejects.toThrow(
      "Confirmed bookings cannot be changed.",
    );
  });
});
