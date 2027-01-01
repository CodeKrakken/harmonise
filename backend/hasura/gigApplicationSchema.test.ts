// @vitest-environment node
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const db = new PGlite();
const event = "11111111-1111-4111-8111-111111111111";
const slots = ["22222222-2222-4222-8222-222222222221", "22222222-2222-4222-8222-222222222222"];
const apps = ["33333333-3333-4333-8333-333333333331", "33333333-3333-4333-8333-333333333332", "33333333-3333-4333-8333-333333333333"];
const newApp = "33333333-3333-4333-8333-333333333334";
const session = (id: string) => JSON.stringify({ "x-hasura-user-id": id, "x-hasura-role": "user" });

async function migration(name: string) {
  const sql = await readFile(`hasura/migrations/default/${name}/up.sql`, "utf8");
  await db.exec("BEGIN");
  try {
    await db.exec(sql);
    await db.exec("COMMIT");
  } catch (error) {
    await db.exec("ROLLBACK");
    throw error;
  }
}

describe("gig-level application migration", () => {
  beforeAll(async () => {
    for (const name of [
      "001_accounts_and_profiles", "1796574701235_events_and_performance_slots",
      "1796590000000_applications_and_bookings", "1796600000000_venue_availability_and_bookings",
      "1796610000000_reviews_and_event_history", "1796620000000_ticketing",
      "1796630000000_event_cancellation", "1796650000000_percentage_basis",
    ]) await migration(name);
    await db.exec(`
      INSERT INTO public.user_accounts (id, email, name, account_type) VALUES
        ('promoter', 'p@example.test', 'Promoter', 'promoter'),
        ('band1', 'b1@example.test', 'Band 1', 'band'),
        ('band2', 'b2@example.test', 'Band 2', 'band'),
        ('band3', 'b3@example.test', 'Band 3', 'band');
      INSERT INTO public.profiles (id, account_type, name, contact_email)
        SELECT id, account_type, name, email FROM public.user_accounts;
      INSERT INTO public.promoter_profiles (profile_id) VALUES ('promoter');
      INSERT INTO public.band_profiles (profile_id) VALUES ('band1'), ('band2'), ('band3');
    `);
    await db.query(`INSERT INTO public.events
      (id, promoter_id, title, description, starts_at, location, ticket_price_pence, capacity, status)
      VALUES ($1, 'promoter', 'Show', 'Live', '2030-07-14T19:00:00Z', 'London', 0, 100, 'open')`, [event]);
    for (const slot of slots) {
      await db.query(`INSERT INTO public.performance_slots
        (id, event_id, title, genre, start_time, duration_minutes, financial_terms, status)
        VALUES ($1, $2, 'Slot', 'Jazz', '19:30', 45, '{"type":"fixed_fee","amountPence":5000}', 'available')`, [slot, event]);
    }
    for (const [index, app] of apps.entries()) {
      await db.query("SELECT * FROM public.apply_to_slot($1, $2, '', $3::json)", [
        app, slots[index === 0 ? 0 : 1], session(`band${index + 1}`),
      ]);
    }
    await db.query("SELECT * FROM public.invite_application($1, $2::json)", [apps[0], session("promoter")]);
    await db.query("SELECT * FROM public.respond_to_invitation($1, 'accept', $2::json)", [apps[0], session("band1")]);
    await db.query("SELECT * FROM public.invite_application($1, $2::json)", [apps[1], session("promoter")]);
    await db.exec("CREATE SCHEMA harmonise_test; CREATE TABLE harmonise_test.provenance (record_type text, record_id text)");
    await db.query("INSERT INTO harmonise_test.provenance VALUES ('gig_applications', $1)", [apps[1]]);
    await expect(migration("1796660000000_gig_applications"))
      .rejects.toThrow("Clean up controlled-test application records");
    expect((await db.query("SELECT id FROM public.gig_applications")).rows).toHaveLength(3);
    await db.query("DELETE FROM harmonise_test.provenance WHERE record_id = $1", [apps[1]]);
    await migration("1796660000000_gig_applications");
  }, 30_000);
  afterAll(async () => { await db.close(); });

  it("preserves confirmed booking history and deletes other slot applications", async () => {
    const remaining = await db.query<{ id: string; legacy_booking: boolean }>(
      "SELECT id, legacy_booking FROM public.gig_applications",
    );
    expect(remaining.rows).toEqual([{ id: apps[0], legacy_booking: true }]);
    expect((await db.query("SELECT * FROM public.confirmed_bookings")).rows).toHaveLength(1);
    await expect(db.query("SELECT * FROM public.apply_to_slot($1, $2, '', $3::json)", [
      apps[1], slots[1], session("band2"),
    ])).rejects.toThrow("Slot applications are no longer supported");
  });

  it("applies to a gig, offers a different deal and snapshots it on acceptance", async () => {
    const applied = await db.query("SELECT * FROM public.apply_to_event($1, $2, 'hello', $3::json)", [
      newApp, event, session("band2"),
    ]);
    expect(applied.rows).toMatchObject([{ slot_id: null, event_id: event, status: "pending" }]);
    await expect(db.query("SELECT * FROM public.apply_to_event($1, $2, '', $3::json)", [
      apps[1], event, session("band2"),
    ])).rejects.toThrow("already applied");
    await expect(db.query("SELECT * FROM public.apply_to_event($1, $2, '', $3::json)", [
      apps[1], event, session("band1"),
    ])).rejects.toThrow("already applied");
    const offer = { type: "percentage_ticket_revenue", percentage: 30, basis: "net" };
    await expect(db.query("SELECT * FROM public.invite_to_slot($1, $2, $3::jsonb, $4::json)", [
      newApp, slots[1], JSON.stringify({ ...offer, basis: "invalid" }), session("promoter"),
    ])).rejects.toThrow("valid invitation terms");
    await db.query("SELECT * FROM public.invite_to_slot($1, $2, $3::jsonb, $4::json)", [
      newApp, slots[1], JSON.stringify(offer), session("promoter"),
    ]);
    await db.query("SELECT * FROM public.respond_to_invitation($1, 'accept', $2::json)", [
      newApp, session("band2"),
    ]);
    const booking = await db.query<{ financial_terms: unknown }>(
      "SELECT financial_terms FROM public.confirmed_bookings WHERE application_id = $1", [newApp],
    );
    expect(booking.rows[0].financial_terms).toEqual(offer);
  });

  it("removes slot labels while preserving historical bookings and accepting new offers", async () => {
    await migration("1796670000000_private_event_drafts");
    await migration("1796680000000_remove_slot_labels");
    const columns = await db.query<{ column_name: string }>(`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'performance_slots'
        AND column_name IN ('title', 'genre')
    `);
    expect(columns.rows).toHaveLength(0);
    const historical = await db.query<{ slot_title: string }>(
      "SELECT slot_title FROM public.confirmed_bookings WHERE application_id = $1", [apps[0]],
    );
    expect(historical.rows[0].slot_title).toBe("Slot");
    const anotherEvent = "55555555-5555-4555-8555-555555555555";
    const anotherSlot = "66666666-6666-4666-8666-666666666666";
    const payload = [{ id: anotherSlot, startTime: "20:00", durationMinutes: 45,
      financialTerms: { type: "fixed_fee", amountPence: 5000 }, status: "available" }];
    await db.query(`SELECT * FROM public.publish_event($1, 'Show', 'Live',
      '2030-07-14T19:00:00Z', 'London', 0, 100, $2::jsonb, $3::json)`, [
      anotherEvent, JSON.stringify(payload), session("promoter"),
    ]);
    await db.query("SELECT * FROM public.apply_to_event($1, $2, '', $3::json)", [
      apps[2], anotherEvent, session("band3"),
    ]);
    await db.query("SELECT * FROM public.invite_to_slot($1, $2, $3::jsonb, $4::json)", [
      apps[2], anotherSlot, JSON.stringify({ type: "fixed_fee", amountPence: 10000 }), session("promoter"),
    ]);
    await db.query("SELECT * FROM public.respond_to_invitation($1, 'accept', $2::json)", [
      apps[2], session("band3"),
    ]);
    const booking = await db.query<{ slot_title: string; financial_terms: unknown }>(
      "SELECT slot_title, financial_terms FROM public.confirmed_bookings WHERE application_id = $1", [apps[2]],
    );
    expect(booking.rows[0]).toEqual({ slot_title: "Performance slot", financial_terms: { type: "fixed_fee", amountPence: 10000 } });
  });

  it("preserves historical door splits while requiring a basis for new or changed deals", async () => {
    const eventId = "77777777-7777-4777-8777-777777777777";
    const slot = "88888888-8888-4888-8888-888888888881";
    const spare = "88888888-8888-4888-8888-888888888882";
    const newSlot = "88888888-8888-4888-8888-888888888883";
    const application = "99999999-9999-4999-8999-999999999999";
    const legacy = { type: "door_split", bandPercentage: 50 };
    const payload = [slot, spare].map((id) => ({
      id, startTime: "20:00", durationMinutes: 45, financialTerms: legacy, status: "available",
    }));
    await db.query(`SELECT * FROM public.publish_event($1, 'Show', 'Live',
      '2030-07-14T19:00:00Z', 'London', 0, 100, $2::jsonb, $3::json)`,
    [eventId, JSON.stringify(payload), session("promoter")]);
    await db.query("SELECT * FROM public.apply_to_event($1, $2, '', $3::json)",
      [application, eventId, session("band1")]);
    await db.query("SELECT * FROM public.invite_to_slot($1, $2, $3::jsonb, $4::json)",
      [application, slot, JSON.stringify({ type: "fixed_fee", amountPence: 5000 }), session("promoter")]);
    await db.query("UPDATE public.gig_applications SET offered_terms = $2::jsonb WHERE id = $1",
      [application, JSON.stringify(legacy)]);

    await migration("1796750000000_door_split_basis");
    await db.query("UPDATE public.performance_slots SET financial_terms = financial_terms WHERE id = $1", [spare]);
    await expect(db.query("UPDATE public.performance_slots SET financial_terms = $2::jsonb WHERE id = $1",
      [spare, JSON.stringify({ ...legacy, bandPercentage: 60 })])).rejects.toThrow("Choose gross or net");
    await expect(db.query("UPDATE public.gig_applications SET offered_terms = $2::jsonb WHERE id = $1",
      [application, JSON.stringify({ ...legacy, basis: "invalid" })])).rejects.toThrow("Choose gross or net");
    const insertSlot = (terms: unknown) => db.query(`INSERT INTO public.performance_slots
      (id, event_id, start_time, duration_minutes, financial_terms, status)
      VALUES ($1, $2, '21:00', 45, $3::jsonb, 'available')`, [newSlot, eventId, JSON.stringify(terms)]);
    await expect(insertSlot(legacy)).rejects.toThrow("Choose gross or net");
    await insertSlot({ ...legacy, basis: "net" });
    await db.query("UPDATE public.performance_slots SET financial_terms = $2::jsonb WHERE id = $1",
      [spare, JSON.stringify({ ...legacy, basis: "gross" })]);
    await db.query("SELECT * FROM public.respond_to_invitation($1, 'accept', $2::json)",
      [application, session("band1")]);
    const booking = await db.query("SELECT financial_terms FROM public.confirmed_bookings WHERE application_id = $1", [application]);
    expect(booking.rows).toEqual([{ financial_terms: legacy }]);
    await db.exec("BEGIN");
    try {
      await db.exec(await readFile("hasura/migrations/default/1796750000000_door_split_basis/down.sql", "utf8"));
      await db.query("UPDATE public.performance_slots SET financial_terms = $2::jsonb WHERE id = $1",
        [spare, JSON.stringify(legacy)]);
    } finally {
      await db.exec("ROLLBACK");
    }
  });

  it("removes booking slot titles and continues to create correct booking snapshots", async () => {
    const oldBookingCount = (await db.query("SELECT id FROM public.confirmed_bookings")).rows.length;
    await migration("1796760000000_remove_booking_slot_title");
    const columns = await db.query(`SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'confirmed_bookings' AND column_name = 'slot_title'`);
    expect(columns.rows).toHaveLength(0);
    expect((await db.query("SELECT id FROM public.confirmed_bookings")).rows).toHaveLength(oldBookingCount);
    const eventId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const slot = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const application = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const offer = { type: "percentage_ticket_revenue", percentage: 30, basis: "net" };
    await db.query(`SELECT * FROM public.publish_event($1, 'Show', 'Live',
      '2030-07-14T19:00:00Z', 'London', 0, 100, $2::jsonb, $3::json)`, [eventId,
      JSON.stringify([{ id: slot, startTime: "20:00", durationMinutes: 45,
        financialTerms: { type: "fixed_fee", amountPence: 5000 }, status: "available" }]), session("promoter")]);
    await db.query("SELECT * FROM public.apply_to_event($1, $2, '', $3::json)",
      [application, eventId, session("band1")]);
    await db.query("SELECT * FROM public.invite_to_slot($1, $2, $3::jsonb, $4::json)",
      [application, slot, JSON.stringify(offer), session("promoter")]);
    await db.query("SELECT * FROM public.respond_to_invitation($1, 'accept', $2::json)",
      [application, session("band1")]);
    const booking = await db.query("SELECT slot_id, financial_terms FROM public.confirmed_bookings WHERE application_id = $1", [application]);
    expect(booking.rows).toEqual([{ slot_id: slot, financial_terms: offer }]);
    await expect(db.exec(await readFile("hasura/migrations/default/1796760000000_remove_booking_slot_title/down.sql", "utf8")))
      .rejects.toThrow("Booking slot titles cannot be restored");
  });

  it("separates invitations from gig-level applications and preserves existing offers", async () => {
    const previous = await db.query("SELECT id, event_id, slot_id, offered_terms FROM public.gig_applications WHERE slot_id IS NOT NULL ORDER BY id");
    await db.exec("CREATE FUNCTION harmonise_test.assert_cancellable(uuid, uuid) RETURNS void LANGUAGE sql AS 'SELECT'");
    await expect(migration("1796770000000_separate_gig_invitations"))
      .rejects.toThrow("Controlled-test provenance and cleanup must be migrated");
    expect((await db.query("SELECT id, event_id, slot_id, offered_terms FROM public.gig_applications WHERE slot_id IS NOT NULL ORDER BY id")).rows)
      .toEqual(previous.rows);
    await db.exec("DROP FUNCTION harmonise_test.assert_cancellable(uuid, uuid)");
    await migration("1796770000000_separate_gig_invitations");
    const columns = await db.query(`SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'gig_applications'
        AND column_name IN ('slot_id', 'offered_terms')`);
    expect(columns.rows).toHaveLength(0);
    expect((await db.query("SELECT id, event_id, slot_id, offered_terms FROM public.gig_invitations ORDER BY id")).rows)
      .toEqual(previous.rows);

    const eventId = "abcdabcd-abcd-4abc-8abc-abcdabcdabcd";
    const slot = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    const application = "ffffffff-ffff-4fff-8fff-ffffffffffff";
    const offer = { type: "percentage_ticket_revenue", percentage: 30, basis: "net" };
    await db.query(`SELECT * FROM public.publish_event($1, 'Show', 'Live',
      '2030-07-14T19:00:00Z', 'London', 0, 100, $2::jsonb, $3::json)`, [eventId,
      JSON.stringify([{ id: slot, startTime: "20:00", durationMinutes: 45,
        financialTerms: { type: "fixed_fee", amountPence: 5000 }, status: "available" }]), session("promoter")]);
    const applied = await db.query("SELECT * FROM public.apply_to_event($1, $2, '', $3::json)",
      [application, eventId, session("band1")]);
    expect(applied.rows[0]).not.toHaveProperty("slot_id");
    expect((await db.query("SELECT * FROM public.gig_invitations WHERE id = $1", [application])).rows).toHaveLength(0);
    await expect(db.query("SELECT * FROM public.invite_to_slot($1, $2, $3::jsonb, $4::json)",
      [application, slot, JSON.stringify(offer), session("band2")])).rejects.toThrow("does not belong");
    await db.query("SELECT * FROM public.invite_to_slot($1, $2, $3::jsonb, $4::json)",
      [application, slot, JSON.stringify(offer), session("promoter")]);
    expect((await db.query("SELECT slot_id, offered_terms FROM public.gig_invitations WHERE id = $1", [application])).rows)
      .toEqual([{ slot_id: slot, offered_terms: offer }]);
    await expect(db.query("UPDATE public.gig_invitations SET offered_terms = $2::jsonb WHERE id = $1",
      [application, JSON.stringify({ type: "fixed_fee", amountPence: 0 })]))
      .rejects.toThrow("Invitation details cannot be changed");
    await expect(db.query("SELECT * FROM public.respond_to_invitation($1, 'accept', $2::json)",
      [application, session("band2")])).rejects.toThrow("does not belong");
    await db.query("SELECT * FROM public.respond_to_invitation($1, 'accept', $2::json)", [application, session("band1")]);
    expect((await db.query("SELECT slot_id, financial_terms FROM public.confirmed_bookings WHERE application_id = $1", [application])).rows)
      .toEqual([{ slot_id: slot, financial_terms: offer }]);
  });

  it("accepts door splits with a basis and no-guarantee offers", async () => {
    const eventId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const slotIds = ["eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1", "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2"];
    const applicationIds = ["ffffffff-ffff-4fff-8fff-fffffffffff1", "ffffffff-ffff-4fff-8fff-fffffffffff2"];
    const payload = slotIds.map((id) => ({ id, startTime: "20:00", durationMinutes: 45,
      financialTerms: { type: "fixed_fee", amountPence: 5000 }, status: "available" }));
    await db.query(`SELECT * FROM public.publish_event($1, 'Show', 'Live',
      '2030-07-14T19:00:00Z', 'London', 0, 100, $2::jsonb, $3::json)`,
    [eventId, JSON.stringify(payload), session("promoter")]);
    for (const [index, id] of applicationIds.entries()) {
      await db.query("SELECT * FROM public.apply_to_event($1, $2, '', $3::json)",
        [id, eventId, session(`band${index + 1}`)]);
    }
    const doorSplit = { type: "door_split", bandPercentage: 50, basis: "net" };
    await expect(db.query("SELECT * FROM public.invite_to_slot($1, $2, $3::jsonb, $4::json)",
      [applicationIds[0], slotIds[0], JSON.stringify({ type: "door_split", bandPercentage: 50 }), session("promoter")]))
      .rejects.toThrow("valid invitation terms");
    for (const [index, offer] of [doorSplit, { type: "no_guarantee" }].entries()) {
      await db.query("SELECT * FROM public.invite_to_slot($1, $2, $3::jsonb, $4::json)",
        [applicationIds[index], slotIds[index], JSON.stringify(offer), session("promoter")]);
      await db.query("SELECT * FROM public.respond_to_invitation($1, 'accept', $2::json)",
        [applicationIds[index], session(`band${index + 1}`)]);
      expect((await db.query("SELECT financial_terms FROM public.confirmed_bookings WHERE application_id = $1",
        [applicationIds[index]])).rows).toEqual([{ financial_terms: offer }]);
    }
  });
});
