// @vitest-environment node
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const db = new PGlite();
const draftId = "11111111-1111-4111-8111-111111111111";
const session = (id: string) => JSON.stringify({ "x-hasura-user-id": id, "x-hasura-role": "user" });
async function migration(name: string) {
  const sql = await readFile(`hasura/migrations/default/${name}/up.sql`, "utf8");
  await db.exec("BEGIN");
  try { await db.exec(sql); await db.exec("COMMIT"); }
  catch (error) { await db.exec("ROLLBACK"); throw error; }
}
const save = (id: string, data: unknown, actor: string) =>
  db.query("SELECT * FROM public.save_event_draft($1, $2::jsonb, $3::json)", [id, JSON.stringify(data), session(actor)]);

describe("private incomplete gig drafts", () => {
  beforeAll(async () => {
    for (const name of [
      "001_accounts_and_profiles", "1796574701235_events_and_performance_slots",
      "1796590000000_applications_and_bookings", "1796600000000_venue_availability_and_bookings",
      "1796610000000_reviews_and_event_history", "1796620000000_ticketing",
      "1796630000000_event_cancellation", "1796650000000_percentage_basis",
      "1796660000000_gig_applications", "1796670000000_private_event_drafts", "1796680000000_remove_slot_labels",
      "1796720000000_require_percentage_basis", "1796730000000_optional_draft_percentage_basis",
      "1796740000000_require_published_slots",
    ]) await migration(name);
    await db.exec(`
      INSERT INTO public.user_accounts (id, email, name, account_type) VALUES
        ('promoter', 'p@example.test', 'Promoter', 'promoter'),
        ('other', 'o@example.test', 'Other', 'promoter'),
        ('band', 'b@example.test', 'Band', 'band');
      INSERT INTO public.profiles (id, account_type, name, contact_email)
        SELECT id, account_type, name, email FROM public.user_accounts;
      INSERT INTO public.promoter_profiles (profile_id) VALUES ('promoter'), ('other');
      INSERT INTO public.band_profiles (profile_id) VALUES ('band');
    `);
  }, 30_000);
  afterAll(async () => { await db.close(); });

  it("saves empty and partial content only for the owning promoter", async () => {
    await save(draftId, {}, "promoter");
    const updated = await save(draftId, { title: "Partial", dateParts: { day: "3" } }, "promoter");
    expect(updated.rows).toMatchObject([{ status: "draft", title: null, starts_at: null,
      draft_data: { title: "Partial", dateParts: { day: "3" } } }]);
    await expect(save(draftId, { title: "stolen" }, "other")).rejects.toThrow("does not belong to you");
    await expect(save(draftId, { title: 7 }, "promoter")).rejects.toThrow("valid draft data");
    await expect(save(draftId, { unknownField: "not retained" }, "promoter")).rejects.toThrow("valid draft data");
    await expect(save("22222222-2222-4222-8222-222222222222", {}, "band"))
      .rejects.toThrow("Only promoters");
    await expect(db.query("SELECT * FROM public.apply_to_event($1, $2, '', $3::json)", [
      "33333333-3333-4333-8333-333333333333", draftId, session("band"),
    ])).rejects.toThrow("not available");
  });

  it("allows an owner to cancel an incomplete draft", async () => {
    const id = "77777777-7777-4777-8777-777777777777";
    await save(id, {}, "promoter");
    await expect(db.query("SELECT * FROM public.cancel_event($1, $2::json)", [id, session("other")]))
      .rejects.toThrow("does not belong to you");
    await db.query("SELECT * FROM public.cancel_event($1, $2::json)", [id, session("promoter")]);
    const result = await db.query("SELECT status, status_before_cancellation FROM public.events WHERE id = $1", [id]);
    expect(result.rows).toEqual([{ status: "cancelled", status_before_cancellation: "draft" }]);
  });

  it("saves a percentage slot before a gross or net basis is selected", async () => {
    const id = "77777777-7777-4777-8777-777777777778";
    const slot = { id: "44444444-4444-4444-8444-444444444444", status: "available",
      arrangement: "percentage_ticket_revenue", basis: "", startTime: "", duration: "", fee: "", minimum: "", percentage: "" };
    const saved = await save(id, { slots: [slot] }, "promoter");
    expect(saved.rows).toMatchObject([{ draft_data: { slots: [slot] } }]);
    await expect(save(id, { slots: [{ ...slot, basis: "unknown" }] }, "promoter"))
      .rejects.toThrow("valid draft data");
  });

  it("blocks rollback until empty draft bases have been resolved", async () => {
    const id = "77777777-7777-4777-8777-777777777778";
    const down = await readFile("hasura/migrations/default/1796730000000_optional_draft_percentage_basis/down.sql", "utf8");
    await expect(db.exec(down)).rejects.toThrow("drafts have an empty percentage basis");
    const slot = { id: "44444444-4444-4444-8444-444444444444", status: "available",
      arrangement: "percentage_ticket_revenue", basis: "gross", startTime: "", duration: "", fee: "", minimum: "", percentage: "" };
    await save(id, { slots: [slot] }, "promoter");
    await db.exec("BEGIN");
    try {
      await db.exec(down);
      await expect(save(id, { slots: [{ ...slot, basis: "" }] }, "promoter"))
        .rejects.toThrow("valid draft data");
    } finally {
      await db.exec("ROLLBACK");
    }
  });

  it("publishes atomically after full validation", async () => {
    const slots = [{ id: "44444444-4444-4444-8444-444444444444", title: "Slot", genre: "Unspecified",
      startTime: "19:30", durationMinutes: 45, status: "available", financialTerms: { type: "fixed_fee", amountPence: 5000 } }];
    const publish = (title: string, actor: string) => db.query(
      "SELECT * FROM public.publish_event_draft($1, $2, 'Live', '2030-07-14T19:00:00Z', 'London', 0, 100, $3::jsonb, $4::json)",
      [draftId, title, JSON.stringify(slots), session(actor)],
    );
    await expect(publish("Show", "other")).rejects.toThrow("does not belong to you");
    await expect(publish("", "promoter")).rejects.toThrow();
    expect((await db.query<{ status: string }>("SELECT status FROM public.events WHERE id = $1", [draftId])).rows[0].status).toBe("draft");
    await publish("Show", "promoter");
    const result = await db.query("SELECT status, title, draft_data FROM public.events WHERE id = $1", [draftId]);
    expect(result.rows).toEqual([{ status: "open", title: "Show", draft_data: null }]);
    expect((await db.query("SELECT * FROM public.performance_slots WHERE event_id = $1", [draftId])).rows).toHaveLength(1);
    await expect(save(draftId, {}, "promoter")).rejects.toThrow("unavailable");
  });

  it("rejects a slotless publication without changing the saved draft", async () => {
    const id = "77777777-7777-4777-8777-777777777779";
    await save(id, { title: "Partial" }, "promoter");
    await expect(db.query(`SELECT * FROM public.publish_event_draft($1, 'Show', 'Live',
      '2030-07-14T19:00:00Z', 'London', 0, 100, '[]'::jsonb, $2::json)`, [id, session("promoter")]))
      .rejects.toThrow("Add a performance slot");
    const saved = await db.query("SELECT status, draft_data FROM public.events WHERE id = $1", [id]);
    expect(saved.rows).toEqual([{ status: "draft", draft_data: { title: "Partial" } }]);
  });

  it("also rejects a slotless direct publication atomically", async () => {
    const id = "77777777-7777-4777-8777-777777777781";
    await expect(db.query(`SELECT * FROM public.publish_event($1, 'Show', 'Live',
      '2030-07-14T19:00:00Z', 'London', 0, 100, '[]'::jsonb, $2::json)`, [id, session("promoter")]))
      .rejects.toThrow("Add a performance slot");
    const event = await db.query("SELECT id FROM public.events WHERE id = $1", [id]);
    expect(event.rows).toHaveLength(0);
  });

  it("restores the previous draft publication behavior on rollback", async () => {
    const id = "77777777-7777-4777-8777-777777777780";
    await db.exec("BEGIN");
    try {
      await db.exec(await readFile("hasura/migrations/default/1796740000000_require_published_slots/down.sql", "utf8"));
      await save(id, {}, "promoter");
      await db.query(`SELECT * FROM public.publish_event_draft($1, 'Show', 'Live',
        '2030-07-14T19:00:00Z', 'London', 0, 100, '[]'::jsonb, $2::json)`, [id, session("promoter")]);
      const event = await db.query("SELECT status FROM public.events WHERE id = $1", [id]);
      expect(event.rows).toEqual([{ status: "open" }]);
      const directId = "77777777-7777-4777-8777-777777777782";
      await db.query(`SELECT * FROM public.publish_event($1, 'Show', 'Live',
        '2030-07-14T19:00:00Z', 'London', 0, 100, '[]'::jsonb, $2::json)`, [directId, session("promoter")]);
      expect((await db.query("SELECT status FROM public.events WHERE id = $1", [directId])).rows)
        .toEqual([{ status: "open" }]);
    } finally {
      await db.exec("ROLLBACK");
    }
  });

  it("tracks the draft-to-booking workflow through controlled-test wrappers", async () => {
    await db.exec(`
      INSERT INTO public.user_accounts (id, email, name, account_type)
        VALUES ('venue', 'v@example.test', 'Venue', 'venue');
      CREATE ROLE harmonise_test_runtime;
      CREATE ROLE harmonise_test_operator;
    `);
    await db.exec(await readFile("hasura/test-only/migrations/1796640000000_session_provenance/up.sql", "utf8"));
    await db.exec(await readFile("hasura/test-only/migrations/1796690000000_gig_application_provenance/up.sql", "utf8"));
    const run = "88888888-8888-4888-8888-888888888888";
    const id = "99999999-9999-4999-8999-999999999999";
    const slot = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const application = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    await db.query("SELECT harmonise_test.create_run($1, now() + interval '1 hour', $2::text[])",
      [run, ["promoter", "band", "venue"]]);
    for (const actor of ["promoter", "band"]) {
      await db.query("SELECT harmonise_test.enrol_session($1, $2, $3, now() + interval '10 minutes')",
        [run, `sess_${actor}`, actor]);
    }
    const testSession = (actor: string) => JSON.stringify({
      "x-hasura-user-id": actor, "x-hasura-role": "user", "x-hasura-session-id": `sess_${actor}`,
    });
    await db.query("SELECT * FROM public.test_save_event_draft($1, '{}'::jsonb, $2::json)", [id, testSession("promoter")]);
    await db.query(`SELECT * FROM public.test_publish_event_draft($1, 'Show', 'Live',
      '2030-07-14T19:00:00Z', 'London', 0, 100, $2::jsonb, $3::json)`, [id,
      JSON.stringify([{ id: slot, startTime: "19:30", durationMinutes: 45, status: "available",
        financialTerms: { type: "fixed_fee", amountPence: 5000 } }]), testSession("promoter")]);
    await db.query("SELECT * FROM public.test_apply_to_event($1, $2, '', $3::json)",
      [application, id, testSession("band")]);
    await db.query("SELECT * FROM public.test_invite_to_slot($1, $2, $3::jsonb, $4::json)",
      [application, slot, JSON.stringify({ type: "percentage_ticket_revenue", percentage: 30, basis: "net" }), testSession("promoter")]);
    await db.query("SELECT * FROM public.test_respond_to_invitation($1, 'accept', $2::json)",
      [application, testSession("band")]);
    const records = await db.query<{ record_type: string }>(
      "SELECT record_type FROM harmonise_test.provenance WHERE run_id = $1 ORDER BY record_type", [run]);
    expect(records.rows.map((row) => row.record_type)).toEqual([
      "confirmed_bookings", "events", "gig_applications", "performance_slots",
    ]);
  });
});
