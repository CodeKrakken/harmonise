// @vitest-environment node
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const db = new PGlite();
const eventId = "11111111-1111-4111-8111-111111111111";
const session = (id: string) => JSON.stringify({ "x-hasura-user-id": id, "x-hasura-role": "user" });
const setLocation = (venue: string | null, city: string, postcode: string, actor = "promoter") =>
  db.query("SELECT * FROM public.set_event_location($1, $2, $3, $4, $5::json)",
    [eventId, venue, city, postcode, session(actor)]);

describe("gig location persistence", () => {
  beforeAll(async () => {
    for (const name of [
      "001_accounts_and_profiles", "1796574701235_events_and_performance_slots",
      "1796590000000_applications_and_bookings", "1796600000000_venue_availability_and_bookings",
      "1796610000000_reviews_and_event_history", "1796620000000_ticketing",
      "1796630000000_event_cancellation", "1796650000000_percentage_basis",
      "1796660000000_gig_applications", "1796670000000_private_event_drafts",
      "1796680000000_remove_slot_labels", "1796690000000_location_details",
      "1796780000000_city_postcode_consistency",
    ]) await db.exec(await readFile(`hasura/migrations/default/${name}/up.sql`, "utf8"));
    await db.exec(`
      INSERT INTO public.user_accounts (id, email, name, account_type) VALUES
        ('promoter', 'p@example.test', 'Promoter', 'promoter'),
        ('other', 'o@example.test', 'Other', 'promoter'),
        ('band', 'b@example.test', 'Band', 'band'),
        ('venue', 'v@example.test', 'Belfast Stage', 'venue'),
        ('venue2', 'v2@example.test', 'Second Belfast Stage', 'venue'),
        ('incomplete', 'i@example.test', 'Incomplete', 'venue');
      INSERT INTO public.profiles (id, account_type, name, contact_email)
        SELECT id, account_type, name, email FROM public.user_accounts;
      INSERT INTO public.promoter_profiles (profile_id) VALUES ('promoter'), ('other');
      INSERT INTO public.venue_profiles (profile_id, city, postcode) VALUES
        ('venue', 'Belfast', 'BT1 5GS'), ('venue2', 'Belfast', 'BT1 5GS'), ('incomplete', '', '');
    `);
    await db.query("SELECT * FROM public.save_event_draft($1, '{}'::jsonb, $2::json)", [eventId, session("promoter")]);
  }, 30_000);
  afterAll(async () => { await db.close(); });

  it("uses the venue's authoritative city and postcode and derives currency", async () => {
    const result = await setLocation("venue", "London", "SW1A 1AA");
    expect(result.rows).toMatchObject([{ location_venue_id: "venue", location_venue_name: "Belfast Stage",
      location: "Belfast Stage", city: "Belfast", postcode: "BT1 5GS", currency_code: "GBP", currency_symbol: "£" }]);
    await expect(setLocation("incomplete", "", "")).rejects.toThrow("valid city and postcode");
    await expect(setLocation("venue", "", "", "other")).rejects.toThrow("does not belong to you");
  });

  it("allows manual or empty location details for drafts", async () => {
    const manual = await setLocation(null, "Belfast", "BT1 5GS");
    expect(manual.rows).toMatchObject([{ location_venue_id: null, city: "Belfast",
      postcode: "BT1 5GS", currency_code: "GBP", currency_symbol: "£" }]);
    const empty = await setLocation(null, "", "");
    expect(empty.rows).toMatchObject([{ city: "", postcode: "", currency_code: null, currency_symbol: null }]);
  });

  it("rejects malformed or incomplete manual city and postcode values at the database boundary", async () => {
    await expect(setLocation(null, "Belfast", "not a postcode")).rejects.toThrow("valid full UK postcode");
    await expect(setLocation(null, "Belfast", "")).rejects.toThrow("both a city and postcode");
    await expect(setLocation(null, "", "BT1 5GS")).rejects.toThrow("both a city and postcode");
  });

  it("clears structured details if an older client changes the legacy location", async () => {
    await setLocation("venue", "", "");
    await db.query("UPDATE public.events SET location = 'London' WHERE id = $1", [eventId]);
    const updated = await db.query("SELECT location_venue_id, city, postcode, currency_code FROM public.events WHERE id = $1", [eventId]);
    expect(updated.rows).toEqual([{ location_venue_id: null, city: "", postcode: "", currency_code: null }]);
  });

  it("supports controlled-test provenance for location changes", async () => {
    await db.exec("CREATE ROLE harmonise_test_runtime; CREATE ROLE harmonise_test_operator;");
    await db.exec(await readFile("hasura/test-only/migrations/1796640000000_session_provenance/up.sql", "utf8"));
    await db.exec(await readFile("hasura/test-only/migrations/1796690000000_gig_application_provenance/up.sql", "utf8"));
    await db.exec(await readFile("hasura/test-only/migrations/1796700000000_location_provenance/up.sql", "utf8"));
    await db.exec(await readFile("hasura/test-only/migrations/1796710000000_location_read_grants/up.sql", "utf8"));
    const privileges = await db.query(`SELECT has_column_privilege('harmonise_test_runtime',
      'public.events', 'city', 'SELECT') AS allowed`);
    expect(privileges.rows).toEqual([{ allowed: true }]);
    const run = "22222222-2222-4222-8222-222222222222";
    const draft = "33333333-3333-4333-8333-333333333333";
    await db.query("SELECT harmonise_test.create_run($1, now() + interval '1 hour', $2::text[])",
      [run, ["promoter", "band", "venue"]]);
    await db.query("SELECT harmonise_test.enrol_session($1, 'sess_promoter', 'promoter', now() + interval '10 minutes')", [run]);
    const actor = JSON.stringify({ "x-hasura-user-id": "promoter", "x-hasura-role": "user",
      "x-hasura-session-id": "sess_promoter" });
    await db.query("SELECT * FROM public.test_save_event_draft($1, '{}'::jsonb, $2::json)", [draft, actor]);
    const saved = await db.query("SELECT city, postcode FROM public.test_set_event_location($1, 'venue', '', '', $2::json)",
      [draft, actor]);
    expect(saved.rows).toEqual([{ city: "Belfast", postcode: "BT1 5GS" }]);
  });
  it("keeps linked gig locations consistent when a venue changes or is removed", async () => {
    const run = "44444444-4444-4444-8444-444444444444";
    const draft = "55555555-5555-4555-8555-555555555555";
    const actor = JSON.stringify({
      "x-hasura-user-id": "promoter",
      "x-hasura-role": "user",
      "x-hasura-session-id": "sess_venuechange",
    });
    await db.query("SELECT harmonise_test.create_run($1, now() + interval '1 hour', $2::text[])",
      [run, ["promoter", "band", "venue"]]);
    await db.query("SELECT harmonise_test.enrol_session($1, 'sess_venuechange', 'promoter', now() + interval '10 minutes')", [run]);
    await db.query("SELECT * FROM public.test_save_event_draft($1, '{}'::jsonb, $2::json)", [draft, actor]);
    await db.query("SELECT * FROM public.test_set_event_location($1, 'venue2', '', '', $2::json)", [draft, actor]);

    await db.query("CREATE FUNCTION pg_temp.change_test_venue(hasura_session json, remove_venue boolean) RETURNS void LANGUAGE plpgsql AS 'BEGIN PERFORM harmonise_test.begin_operation(hasura_session); UPDATE public.venue_profiles SET city = ''Derry'', postcode = ''BT48 6AA'' WHERE profile_id = ''venue2'' AND NOT remove_venue; UPDATE public.profiles SET name = ''Derry Stage'' WHERE id = ''venue2'' AND NOT remove_venue; IF remove_venue THEN DELETE FROM public.venue_profiles WHERE profile_id = ''venue2''; END IF; PERFORM set_config(''harmonise_test.capability'', '''', true); END;';");
await db.query("SELECT pg_temp.change_test_venue($1::json, false)", [actor]);
    const changed = await db.query("SELECT location_venue_id, location_venue_name, location, city, postcode FROM public.events WHERE id = $1", [draft]);
    expect(changed.rows).toEqual([{
      location_venue_id: "venue2", location_venue_name: "Derry Stage", location: "Derry Stage",
      city: "Derry", postcode: "BT48 6AA",
    }]);
    await db.query("SELECT pg_temp.change_test_venue($1::json, true)", [actor]);
    const removed = await db.query("SELECT location_venue_id, location_venue_name, location, city, postcode FROM public.events WHERE id = $1", [draft]);
    expect(removed.rows).toEqual([{
      location_venue_id: null, location_venue_name: null, location: "Derry",
      city: "Derry", postcode: "BT48 6AA",
    }]);
  });

});
