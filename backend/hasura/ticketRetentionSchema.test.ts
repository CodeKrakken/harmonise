// @vitest-environment node
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";

describe("ticket retention worker privileges", () => {
  it("allows only an explicitly granted worker to anonymise without table access", async () => {
    const db = new PGlite();
    try {
      for (const path of [
        "hasura/migrations/default/001_accounts_and_profiles/up.sql",
        "hasura/migrations/default/1796574701235_events_and_performance_slots/up.sql",
        "hasura/migrations/default/1796590000000_applications_and_bookings/up.sql",
        "hasura/migrations/default/1796600000000_venue_availability_and_bookings/up.sql",
        "hasura/migrations/default/1796610000000_reviews_and_event_history/up.sql",
        "hasura/migrations/default/1796620000000_ticketing/up.sql",
        "hasura/drafts/007_ticket_retention_worker/up.sql",
      ]) await db.exec(await readFile(path, "utf8"));
      await db.exec(`
        INSERT INTO public.user_accounts (id, email, name, account_type)
          VALUES ('promoter', 'p@example.test', 'Promoter', 'promoter');
        INSERT INTO public.profiles (id, account_type, name, contact_email)
          VALUES ('promoter', 'promoter', 'Promoter', 'p@example.test');
        INSERT INTO public.promoter_profiles (profile_id) VALUES ('promoter');
        INSERT INTO public.events
          (id, promoter_id, title, description, starts_at, location, ticket_price_pence, capacity, status)
          VALUES ('11111111-1111-4111-8111-111111111111', 'promoter', 'Show', 'Live',
            now() - interval '29 days', 'London', 0, 10, 'completed');
        INSERT INTO public.ticket_types (id, event_id, name, price_pence, quantity)
          VALUES ('22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', 'General', 0, 10);
        INSERT INTO public.ticket_reservations
          (id, ticket_type_id, event_id, attendee_name, attendee_email, quantity, unit_price_pence)
          VALUES ('33333333-3333-4333-8333-333333333333', '22222222-2222-4222-8222-222222222222',
            '11111111-1111-4111-8111-111111111111', 'Alice', 'alice@example.test', 1, 0);
        CREATE ROLE retention_test_owner NOLOGIN;
        GRANT USAGE, CREATE ON SCHEMA public TO retention_test_owner;
        GRANT SELECT (id, starts_at) ON public.events TO retention_test_owner;
        GRANT SELECT (id, ticket_type_id, event_id, attendee_name, attendee_email,
          quantity, unit_price_pence, created_at) ON public.ticket_reservations TO retention_test_owner;
        GRANT UPDATE (attendee_name, attendee_email) ON public.ticket_reservations TO retention_test_owner;
        ALTER FUNCTION public.anonymise_expired_ticket_reservations() OWNER TO retention_test_owner;
        REVOKE CREATE ON SCHEMA public FROM retention_test_owner;
        CREATE ROLE retention_test_worker NOLOGIN;
        SET ROLE retention_test_worker;
      `);
      await expect(db.query("SELECT public.anonymise_expired_ticket_reservations()")).rejects.toThrow("permission denied");
      await db.exec("RESET ROLE; GRANT EXECUTE ON FUNCTION public.anonymise_expired_ticket_reservations() TO retention_test_worker; SET ROLE retention_test_worker;");
      await expect(db.query("SELECT attendee_email FROM public.ticket_reservations")).rejects.toThrow("permission denied");
      expect((await db.query("SELECT public.anonymise_expired_ticket_reservations() AS count")).rows)
        .toEqual([{ count: 1 }]);
      expect((await db.query("SELECT public.anonymise_expired_ticket_reservations() AS count")).rows)
        .toEqual([{ count: 0 }]);
      await db.exec("RESET ROLE;");
      expect((await db.query("SELECT attendee_name, attendee_email FROM public.ticket_reservations")).rows)
        .toEqual([{ attendee_name: null, attendee_email: null }]);
      await db.exec(await readFile("hasura/drafts/007_ticket_retention_worker/down.sql", "utf8"));
      expect((await db.query(`SELECT prosecdef FROM pg_proc WHERE oid =
        'public.anonymise_expired_ticket_reservations()'::regprocedure`)).rows)
        .toEqual([{ prosecdef: false }]);
    } finally {
      await db.close();
    }
  }, 60_000);
});
