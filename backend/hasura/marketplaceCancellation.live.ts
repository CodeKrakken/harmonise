// Runs only against the verified test Hasura, Clerk Development and Neon services.
import { randomInt, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { Client } from "pg";
import { beforeAll, describe, expect, it } from "vitest";

import type { AccountType, LiveEvent } from "../../shared.types";
import { createAccountProfileStore } from "./accountProfileStore";
import { createClerkTokenSource } from "./clerkTokens";
import type { TokenIdentity } from "./clerkTokens";
import { createEventBookingStore } from "./eventBookingStore";
import { createHasuraClient } from "./hasuraClient";
import { loadLiveTestConfig } from "./liveTestConfig";
import { refuseUnpreparedLiveTests } from "./isolatedTestGuard";
import { readLedger } from "./disposableLedger";
import { connectVerifiedDatabase } from "./verifiedDatabase";

refuseUnpreparedLiveTests();
const config = loadLiveTestConfig((path) => readFileSync(path, "utf8"));
const testEnvPath = fileURLToPath(new URL("../../frontend/.env.test.local", import.meta.url));
const env = parseEnv(readFileSync(testEnvPath, "utf8"));
const databaseUrl = env.HARMONISE_TEST_DATABASE_URL;
if (!databaseUrl) throw new Error("HARMONISE_TEST_DATABASE_URL is required for marketplace live tests.");
let parsedUrl: URL;
try {
  parsedUrl = new URL(databaseUrl);
} catch {
  throw new Error("HARMONISE_TEST_DATABASE_URL must be a valid PostgreSQL URL.");
}
if (
  !["postgres:", "postgresql:"].includes(parsedUrl.protocol) ||
  parsedUrl.hostname === "ep-calm-block-bjb0kh11-pooler.c-3.eu-west-2.aws.neon.tech" ||
  (parsedUrl.port !== "" && parsedUrl.port !== "5432") ||
  parsedUrl.pathname === "/" || !parsedUrl.username || parsedUrl.hash ||
  [...parsedUrl.searchParams].some(([key, value]) =>
    !((key === "sslmode" && ["require", "verify-full"].includes(value)) ||
      (key === "channel_binding" && value === "require")))
) {
  throw new Error("Marketplace live tests require the verified isolated Neon test database.");
}
parsedUrl.search = "";
const connectionString = parsedUrl.href;
const tokens = createClerkTokenSource(config.clerkSecretKey);
const roles: AccountType[] = ["band", "promoter", "venue"];
let identities: Record<AccountType, TokenIdentity>;

function clientFor(role: AccountType) {
  return createHasuraClient({
    endpoint: config.endpoint,
    getAccessToken: async () => (await tokens.mint(config.emails[role])).token,
  });
}

function storeFor(role: AccountType) {
  return createEventBookingStore(clientFor(role));
}

async function dbClient(): Promise<Client> {
  refuseUnpreparedLiveTests();
  const ledgerPath = env.HARMONISE_DISPOSABLE_LEDGER_PATH;
  if (!ledgerPath) throw new Error("A private disposable fixture ledger is required.");
  const target = readLedger(ledgerPath).header.target;
  const client = new Client({
    connectionString,
    ssl: { rejectUnauthorized: true },
    connectionTimeoutMillis: 10_000,
    statement_timeout: 15_000,
  });
  await connectVerifiedDatabase(() => client, {
    project: target.project,
    branch: target.branch,
    database: target.database,
    role: "neondb_owner",
  });
  return client;
}

async function dbPair(): Promise<[Client, Client]> {
  const first = await dbClient();
  try {
    return [first, await dbClient()];
  } catch (error) {
    try {
      await first.end();
    } catch (closeError) {
      throw new AggregateError([error, closeError], "Database connection and cleanup failed.");
    }
    throw error;
  }
}

function session(role: AccountType) {
  return JSON.stringify({
    "x-hasura-role": "user",
    "x-hasura-user-id": identities[role].userId,
  });
}

function newEvent(): LiveEvent {
  return {
    id: randomUUID(),
    promoterId: identities.promoter.userId,
    title: "Isolated cancellation test",
    description: "Test-only marketplace record",
    startsAt: new Date(Date.UTC(2040, 0, 1, 19) + randomInt(10_000) * 86_400_000).toISOString(),
    location: "Test location",
    ticketPricePence: 0,
    capacity: 100,
    status: "open",
    slots: [{
      id: randomUUID(),
      title: "Test slot",
      genre: "Test",
      startTime: "19:00",
      durationMinutes: 45,
      financialTerms: { type: "no_guarantee" },
      status: "available",
    }],
  };
}

async function fixture(kind: "application" | "invitation" | "venue") {
  const event = newEvent();
  const application = randomUUID();
  const request = randomUUID();
  await storeFor("promoter").publish(event);
  if (kind === "invitation") {
    await storeFor("band").apply(application, event.slots[0].id, "Test application");
    await storeFor("promoter").invite(application);
  }
  if (kind === "venue") {
    await storeFor("promoter").requestVenue(request, event.id, identities.venue.userId);
  }
  return { event, application, request };
}

async function waitForLock(observer: Client, pid: number) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const result = await observer.query<{ blocked: boolean }>(
      "SELECT cardinality(pg_blocking_pids($1)) > 0 AS blocked", [pid],
    );
    if (result.rows[0]?.blocked) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("The competing transaction did not acquire the expected lock wait.");
}

beforeAll(async () => {
  const minted = await Promise.all(roles.map((role) => tokens.mint(config.emails[role])));
  identities = { band: minted[0], promoter: minted[1], venue: minted[2] };
  if (new Set(minted.map((identity) => identity.userId)).size !== 3) {
    throw new Error("Marketplace live tests require three distinct test identities.");
  }
  for (const role of roles) {
    const accounts = createAccountProfileStore(clientFor(role));
    const account = await accounts.getAccountById(identities[role].userId);
    if (!account || account.accountType !== role) {
      throw new Error(`The isolated ${role} identity must already have the matching account.`);
    }
  }
}, 120_000);

describe("isolated Hasura marketplace permissions", () => {
  it("shares published events, preserves participant history and denies unauthorized writes", async () => {
    const { event, application, request } = await fixture("invitation");
    const promoter = storeFor("promoter");
    const band = storeFor("band");
    const venue = storeFor("venue");
    expect((await band.getEvents()).some((row) => row.id === event.id)).toBe(true);
    expect((await venue.getApplications()).some((row) => row.id === application)).toBe(false);
    await expect(band.cancel(event.id)).rejects.toThrow();
    await band.respondToInvitation(application, "accept");
    expect((await venue.getBookingHistory()).some((row) => row.eventId === event.id)).toBe(false);
    await promoter.requestVenue(request, event.id, identities.venue.userId);
    await venue.respondToVenue(request, "accept");
    expect((await band.getConfirmedBookings()).find((row) => row.eventId === event.id))
      .toMatchObject({ status: "confirmed", venueId: identities.venue.userId });
    expect((await venue.getConfirmedBookings()).some((row) => row.eventId === event.id)).toBe(true);

    await expect(clientFor("band").request(`
      mutation($id: uuid!) {
        update_confirmed_bookings(where: {event_id: {_eq: $id}}, _set: {status: "cancelled"}) {
          affected_rows
        }
      }`, { id: event.id })).rejects.toThrow();
    await expect(clientFor("band").request(`
      mutation($id: uuid!) {
        update_gig_applications(where: {id: {_eq: $id}}, _set: {status: "cancelled"}) {
          affected_rows
        }
      }`, { id: application })).rejects.toThrow();
    await expect(clientFor("promoter").request(`
      mutation($id: uuid!) {
        update_events(where: {id: {_eq: $id}}, _set: {status: "cancelled"}) {
          affected_rows
        }
      }`, { id: event.id })).rejects.toThrow();
    await promoter.cancel(event.id);
    expect((await band.getApplications()).find((row) => row.id === application))
      .toMatchObject({ status: "cancelled", statusBeforeCancellation: "accepted" });
    expect((await venue.getBookingHistory()).find((row) => row.eventId === event.id))
      .toMatchObject({ status: "cancelled", venueId: identities.venue.userId });
    expect((await venue.getConfirmedBookings()).some((row) => row.eventId === event.id)).toBe(false);
    expect((await venue.getVenueRequests()).find((row) => row.id === request))
      .toMatchObject({ status: "cancelled", statusBeforeCancellation: "accepted" });
    await expect(promoter.cancel(event.id)).rejects.toThrow();
    await expect(band.apply(randomUUID(), event.slots[0].id, "Too late")).rejects.toThrow();
    await expect(promoter.requestVenue(randomUUID(), event.id, identities.venue.userId)).rejects.toThrow();
    const another = { ...newEvent(), startsAt: event.startsAt };
    await promoter.publish(another);
    await promoter.requestVenue(randomUUID(), another.id, identities.venue.userId);
    await promoter.cancel(another.id);
  }, 180_000);

  it("keeps a cancelled draft and its slots private to its owner", async () => {
    const event = newEvent();
    const db = await dbClient();
    try {
      await db.query(`
        INSERT INTO public.events
          (id, promoter_id, title, description, starts_at, location, ticket_price_pence, capacity, status)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'draft')
      `, [event.id, event.promoterId, event.title, event.description, event.startsAt,
        event.location, event.ticketPricePence, event.capacity]);
      await db.query(`
        INSERT INTO public.performance_slots
          (id, event_id, title, genre, start_time, duration_minutes, financial_terms, status)
        VALUES ($1, $2, 'Draft slot', 'Test', '19:00', 45, '{"type":"no_guarantee"}', 'available')
      `, [event.slots[0].id, event.id]);
      await storeFor("promoter").cancel(event.id);
      expect((await storeFor("promoter").getEvents()).find((row) => row.id === event.id))
        .toMatchObject({ status: "cancelled", statusBeforeCancellation: "draft" });
      expect((await storeFor("band").getEvents()).some((row) => row.id === event.id)).toBe(false);
      const slots = await clientFor("band").request<{ performance_slots: { id: string }[] }>(
        "query($id: uuid!) { performance_slots(where: {id: {_eq: $id}}) { id } }",
        { id: event.slots[0].id },
      );
      expect(slots.performance_slots).toEqual([]);
    } finally {
      await db.end();
    }
  }, 120_000);
});

describe("isolated PostgreSQL cancellation transactions", () => {
  it("rolls back cancellation and related changes", async () => {
    const { event, application } = await fixture("invitation");
    const db = await dbClient();
    try {
      await db.query("BEGIN");
      await db.query("SELECT * FROM public.cancel_event($1, $2::json)", [event.id, session("promoter")]);
      await db.query("ROLLBACK");
      const rows = await db.query<{ status: string }>(
        "SELECT status FROM public.gig_applications WHERE id = $1", [application],
      );
      expect(rows.rows).toEqual([{ status: "invited" }]);
      expect((await storeFor("promoter").getEvents()).find((row) => row.id === event.id)?.status)
        .toBe("open");
      await storeFor("promoter").cancel(event.id);
    } finally {
      await db.end();
    }
  }, 120_000);

  it.each(["application", "invitation", "venue"] as const)(
    "serializes cancellation before a concurrent %s operation",
    async (kind) => {
      const { event, application, request } = await fixture(kind);
      const [owner, competitor] = await dbPair();
      try {
        await owner.query("BEGIN");
        await competitor.query("BEGIN");
        await owner.query("SELECT id FROM public.events WHERE id = $1 FOR UPDATE", [event.id]);
        const pid = (await competitor.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0].pid;
        const id = kind === "venue" ? request : application;
        const actor = kind === "venue" ? "venue" : "band";
        const sql = kind === "application"
          ? "SELECT * FROM public.apply_to_slot($1, $2, 'test', $3::json)"
          : kind === "invitation"
            ? "SELECT * FROM public.respond_to_invitation($1, 'accept', $2::json)"
            : "SELECT * FROM public.respond_to_venue_request($1, 'accept', $2::json)";
        const args = kind === "application"
          ? [id, event.slots[0].id, session(actor)] : [id, session(actor)];
        const pending = competitor.query(sql, args)
          .then(() => null, (error: unknown) => error);
        await waitForLock(owner, pid);
        await owner.query("SELECT * FROM public.cancel_event($1, $2::json)", [event.id, session("promoter")]);
        await owner.query("COMMIT");
        expect(await pending).toBeInstanceOf(Error);
        await competitor.query("ROLLBACK");
      } finally {
        await Promise.all([owner.end(), competitor.end()]);
      }
    }, 120_000,
  );

  it.each(["application", "invitation", "venue"] as const)(
    "includes a concurrent %s operation that commits before cancellation",
    async (kind) => {
      const { event, application, request } = await fixture(kind);
      const [owner, competitor] = await dbPair();
      try {
        await owner.query("BEGIN");
        await competitor.query("BEGIN");
        const ownerPid = (await owner.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0].pid;
        if (kind === "application") {
          await competitor.query("SELECT * FROM public.apply_to_slot($1, $2, 'test', $3::json)", [
            application, event.slots[0].id, session("band"),
          ]);
        } else if (kind === "invitation") {
          await competitor.query("SELECT * FROM public.respond_to_invitation($1, 'accept', $2::json)", [
            application, session("band"),
          ]);
        } else {
          await competitor.query("SELECT * FROM public.respond_to_venue_request($1, 'accept', $2::json)", [
            request, session("venue"),
          ]);
        }
        const pending = owner.query("SELECT * FROM public.cancel_event($1, $2::json)", [
          event.id, session("promoter"),
        ]).then(() => null, (error: unknown) => error);
        await waitForLock(competitor, ownerPid);
        await competitor.query("COMMIT");
        expect(await pending).toBeNull();
        await owner.query("COMMIT");
        const table = kind === "venue" ? "venue_booking_requests" : "gig_applications";
        const id = kind === "venue" ? request : application;
        const result = await owner.query<{ status: string; status_before_cancellation: string }>(
          `SELECT status, status_before_cancellation FROM public.${table} WHERE id = $1`, [id],
        );
        expect(result.rows).toEqual([{
          status: "cancelled",
          status_before_cancellation: kind === "application" ? "pending" : "accepted",
        }]);
      } finally {
        await Promise.all([owner.end(), competitor.end()]);
      }
    }, 120_000,
  );
});
