// @vitest-environment node
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const db = new PGlite();
const event = "11111111-1111-4111-8111-111111111111";
const slots = ["22222222-2222-4222-8222-222222222221", "22222222-2222-4222-8222-222222222222"];
const applications = ["33333333-3333-4333-8333-333333333331", "33333333-3333-4333-8333-333333333332"];
const session = (id: string) => JSON.stringify({ "x-hasura-user-id": id, "x-hasura-role": "user" });

describe("percentage basis migration", () => {
  beforeAll(async () => {
    for (const migration of [
      "001_accounts_and_profiles",
      "1796574701235_events_and_performance_slots",
      "1796590000000_applications_and_bookings",
    ]) await db.exec(await readFile(`hasura/migrations/default/${migration}/up.sql`, "utf8"));
    await db.exec(`
      INSERT INTO public.user_accounts (id, email, name, account_type) VALUES
        ('promoter', 'p@example.test', 'Promoter', 'promoter'),
        ('band1', 'b1@example.test', 'Band 1', 'band'),
        ('band2', 'b2@example.test', 'Band 2', 'band');
      INSERT INTO public.profiles (id, account_type, name, contact_email)
        SELECT id, account_type, name, email FROM public.user_accounts;
      INSERT INTO public.promoter_profiles (profile_id) VALUES ('promoter');
      INSERT INTO public.band_profiles (profile_id) VALUES ('band1'), ('band2');
    `);
    await db.exec("CREATE TABLE public.gig_invitations (id uuid PRIMARY KEY, offered_terms jsonb NOT NULL)");
    await db.query(`INSERT INTO public.events
      (id, promoter_id, title, description, starts_at, location, ticket_price_pence, capacity, status)
      VALUES ($1, 'promoter', 'Show', 'Live', '2030-07-14T19:00:00Z', 'London', 0, 100, 'open')`, [event]);
    for (const [index, slot] of slots.entries()) {
      await db.query(`INSERT INTO public.performance_slots
        (id, event_id, title, genre, start_time, duration_minutes, financial_terms, status)
        VALUES ($1, $2, 'Slot', 'Jazz', '19:30', 45, $3::jsonb, 'available')`, [
        slot, event, JSON.stringify(index === 0
          ? { type: "percentage_ticket_revenue", percentage: 25 }
          : { type: "guaranteed_minimum_plus_percentage", minimumPence: 5000, percentage: 10 }),
      ]);
      await db.query("SELECT * FROM public.apply_to_slot($1, $2, '', $3::json)", [
        applications[index], slot, session(`band${index + 1}`),
      ]);
      await db.query("SELECT * FROM public.invite_application($1, $2::json)", [applications[index], session("promoter")]);
    }
    await db.query("SELECT * FROM public.respond_to_invitation($1, 'accept', $2::json)", [
      applications[0], session("band1"),
    ]);
    await db.exec("BEGIN");
    try {
      await db.exec(await readFile("hasura/migrations/default/1796650000000_percentage_basis/up.sql", "utf8"));
      await db.exec("COMMIT");
    } catch (error) {
      await db.exec("ROLLBACK");
      throw error;
    }
  }, 30_000);
  afterAll(async () => { await db.close(); });

  it("backfills historical slots, offers and immutable booking snapshots as gross", async () => {
    for (const [table, column, count] of [
      ["performance_slots", "financial_terms", 2],
      ["gig_applications", "offered_terms", 2],
      ["confirmed_bookings", "financial_terms", 1],
    ] as const) {
      const result = await db.query<{ basis: string }>(`SELECT ${column}->>'basis' AS basis FROM public.${table}`);
      expect(result.rows).toHaveLength(count);
      expect(result.rows.every((row) => row.basis === "gross")).toBe(true);
    }
    await expect(db.query("UPDATE public.confirmed_bookings SET financial_terms = financial_terms"))
      .rejects.toThrow("Confirmed bookings cannot be changed.");
    await expect(db.query(`UPDATE public.performance_slots
      SET financial_terms = '{"type":"percentage_ticket_revenue","percentage":20,"basis":"net"}'::jsonb
      WHERE id = $1`, [slots[1]])).rejects.toThrow("Financial terms cannot change while an invitation is active.");
  });

  it("rejects invalid bases while accepting gross and net", async () => {
    for (const basis of ["gross", "net"]) {
      await db.query(`INSERT INTO public.performance_slots
        (id, event_id, title, genre, start_time, duration_minutes, financial_terms, status)
        VALUES (gen_random_uuid(), $1, 'Slot', 'Jazz', '19:30', 45, $2::jsonb, 'available')`, [
        event, JSON.stringify({ type: "percentage_ticket_revenue", percentage: 25, basis }),
      ]);
    }
    await expect(db.query(`INSERT INTO public.performance_slots
      (id, event_id, title, genre, start_time, duration_minutes, financial_terms, status)
      VALUES (gen_random_uuid(), $1, 'Slot', 'Jazz', '19:30', 45, $2::jsonb, 'available')`, [
      event, JSON.stringify({ type: "percentage_ticket_revenue", percentage: 25, basis: "invalid" }),
    ])).rejects.toThrow("performance_slots_percentage_basis_valid");
  });

  it("requires a basis for new percentage terms without requiring one for fixed fees", async () => {
    await db.exec(await readFile("hasura/migrations/default/1796720000000_require_percentage_basis/up.sql", "utf8"));
    const insertSlot = (terms: unknown) => db.query(`INSERT INTO public.performance_slots
      (id, event_id, title, genre, start_time, duration_minutes, financial_terms, status)
      VALUES (gen_random_uuid(), $1, 'Slot', 'Jazz', '19:30', 45, $2::jsonb, 'available')`,
    [event, JSON.stringify(terms)]);
    await expect(insertSlot({ type: "percentage_ticket_revenue", percentage: 25 }))
      .rejects.toThrow("performance_slots_percentage_basis_valid");
    await expect(insertSlot({ type: "guaranteed_minimum_plus_percentage", minimumPence: 5000, percentage: 10, basis: null }))
      .rejects.toThrow("performance_slots_percentage_basis_valid");
    await expect(insertSlot({ type: "fixed_fee", amountPence: 5000 })).resolves.toBeDefined();
    await expect(insertSlot({ type: "percentage_ticket_revenue", percentage: 25, basis: "net" })).resolves.toBeDefined();
    await expect(db.query(`UPDATE public.gig_applications
      SET offered_terms = '{"type":"percentage_ticket_revenue","percentage":25}'::jsonb WHERE id = $1`,
    [applications[1]])).rejects.toThrow("gig_applications_percentage_basis_valid");
    await db.exec("ALTER TABLE public.confirmed_bookings DISABLE TRIGGER protect_confirmed_booking");
    try {
      await expect(db.query(`UPDATE public.confirmed_bookings
        SET financial_terms = '{"type":"percentage_ticket_revenue","percentage":25}'::jsonb WHERE application_id = $1`,
      [applications[0]])).rejects.toThrow("confirmed_bookings_percentage_basis_valid");
    } finally {
      await db.exec("ALTER TABLE public.confirmed_bookings ENABLE TRIGGER protect_confirmed_booking");
    }
    await db.exec(await readFile("hasura/migrations/default/1796780000000_exclusive_percentage_basis/up.sql", "utf8"));
    await expect(insertSlot({ type: "fixed_fee", amountPence: 5000, basis: "gross" }))
      .rejects.toThrow("performance_slots_percentage_basis_exclusive");
    await expect(insertSlot({ type: "fixed_fee", amountPence: 5000, basis: null })).resolves.toBeDefined();
    await expect(insertSlot({ type: "no_guarantee", basis: "net" }))
      .rejects.toThrow("performance_slots_percentage_basis_exclusive");
    await expect(insertSlot({ type: "no_guarantee", basis: null })).resolves.toBeDefined();
    await expect(db.query(`INSERT INTO public.gig_invitations (id, offered_terms)
      VALUES (gen_random_uuid(), '{"type":"fixed_fee","amountPence":5000,"basis":"gross"}'::jsonb)`))
      .rejects.toThrow("gig_invitations_percentage_basis_exclusive");
    await expect(db.query(`INSERT INTO public.gig_invitations (id, offered_terms)
      VALUES (gen_random_uuid(), '{"type":"percentage_ticket_revenue","percentage":25,"basis":"net"}'::jsonb)`))
      .resolves.toBeDefined();
  });
});
