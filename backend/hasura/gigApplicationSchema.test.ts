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
});
