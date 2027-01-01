// Runs only against the verified test Hasura, Clerk Development and Neon services.
import { randomInt, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { setTimeout as sleep } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { AccountType, LiveEvent } from "../../shared.types";
import { createAccountProfileStore } from "./accountProfileStore";
import { createEventBookingStore } from "./eventBookingStore";
import { createHasuraClient } from "./hasuraClient";
import { readLiveTestConfig, readLiveTestEnvironment } from "./liveTestConfig";
import { refuseUnpreparedLiveTests } from "./isolatedTestGuard";
import { finishMarketplaceRun, prepareMarketplaceRun } from "./marketplaceRunLifecycle";
import type { PreparedMarketplaceRun } from "./marketplaceRunLifecycle";
import type { SessionBinding } from "./marketplaceSessions";

refuseUnpreparedLiveTests();
const liveEnvironment = readLiveTestEnvironment((path) => readFileSync(path, "utf8"));
const config = readLiveTestConfig(liveEnvironment);
const roles: AccountType[] = ["band", "promoter", "venue"];
let identities: Record<AccountType, SessionBinding>;
let prepared: PreparedMarketplaceRun | undefined;
let runId: string | undefined;

function clientFor(role: AccountType) {
  return createHasuraClient({
    endpoint: config.endpoint,
    getAccessToken: async () => {
      if (!prepared) throw new Error("Controlled session token is unavailable.");
      return prepared.tokenProvider.getAccessToken(role);
    },
  });
}

function storeFor(role: AccountType) {
  return createEventBookingStore(clientFor(role), { testOnly: true });
}

function newEvent(): LiveEvent {
  if (!runId) throw new Error("A verified marketplace run is required.");
  return {
    id: randomUUID(),
    promoterId: identities.promoter.userId,
    title: `Harmonise run ${runId} marketplace test`,
    description: "Test-only marketplace record",
    startsAt: new Date(Date.UTC(2040, 0, 1, 19) + randomInt(10_000) * 86_400_000).toISOString(),
    location: "Test location",
    ticketPricePence: 0,
    capacity: 100,
    status: "open",
    slots: [{
      id: randomUUID(),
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
    await storeFor("band").applyToGig(application, event.id, "Test application");
    await storeFor("promoter").inviteToSlot(application, event.slots[0].id, event.slots[0].financialTerms);
  }
  if (kind === "venue") {
    await storeFor("promoter").requestVenue(request, event.id, identities.venue.userId);
  }
  return { event, application, request };
}

function sessionArgument(role: AccountType): string {
  const identity = identities[role];
  return JSON.stringify({
    "x-hasura-role": "user",
    "x-hasura-user-id": identity.userId,
    "x-hasura-session-id": identity.sessionId,
  });
}

async function waitBlocked(
  monitor: pg.Client,
  blockedPid: number,
  blockerPid: number,
): Promise<void> {
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    const result = await monitor.query("SELECT $2::int = ANY(pg_blocking_pids($1)) AS blocked", [
      blockedPid, blockerPid,
    ]);
    if (result.rows[0]?.blocked === true) return;
    await sleep(25);
  }
  throw new Error("PostgreSQL did not confirm event-first lock blocking.");
}

async function runCancellationRace(cancelFirst: boolean): Promise<void> {
  const event = newEvent();
  await storeFor("promoter").publish(event);
  const applicationId = randomUUID();
  const connectionString = liveEnvironment.HARMONISE_TEST_DATABASE_URL;
  if (!connectionString) throw new Error("Verified test runtime connection is unavailable.");
  const clients = [new pg.Client({
    connectionString, ssl: { rejectUnauthorized: true }, connectionTimeoutMillis: 10_000,
    statement_timeout: 15_000, query_timeout: 20_000,
  }), new pg.Client({
    connectionString, ssl: { rejectUnauthorized: true }, connectionTimeoutMillis: 10_000,
    statement_timeout: 15_000, query_timeout: 20_000,
  })];
  const [first, second] = clients;
  await Promise.all(clients.map((client) => client.connect()));
  await Promise.all(clients.map((client) => client.query("BEGIN ISOLATION LEVEL READ COMMITTED")));
  const call = (client: pg.Client, name: string, values: unknown[]) =>
    client.query(`SELECT * FROM public.test_${name}(${values.map((_, index) => `$${index + 1}`).join(",")})`, values);
  let pending: Promise<pg.QueryResult> | undefined;
  try {
    const firstPid = (await first.query("SELECT pg_backend_pid() AS pid")).rows[0]?.pid;
    const secondPid = (await second.query("SELECT pg_backend_pid() AS pid")).rows[0]?.pid;
    if (typeof firstPid !== "number" || typeof secondPid !== "number") {
      throw new Error("PostgreSQL concurrency evidence is unavailable.");
    }
    if (cancelFirst) {
      expect((await call(first, "cancel_event", [event.id, sessionArgument("promoter")])).rowCount).toBe(1);
      pending = call(second, "apply_to_event", [
        applicationId, event.id, "Concurrent test", sessionArgument("band"),
      ]);
    } else {
      expect((await call(first, "apply_to_event", [
        applicationId, event.id, "Concurrent test", sessionArgument("band"),
      ])).rowCount).toBe(1);
      pending = call(second, "cancel_event", [event.id, sessionArgument("promoter")]);
    }
    const outcome = pending.then((value) => ({ value }), (error: unknown) => ({ error }));
    await waitBlocked(first, secondPid, firstPid);
    await first.query("COMMIT");
    const result = await outcome;
    if (cancelFirst) {
      expect("error" in result && result.error instanceof Error && result.error.message)
        .toMatch(/not available/i);
      await second.query("ROLLBACK");
      const application = await first.query(
        "SELECT id FROM public.gig_applications WHERE id = $1::uuid", [applicationId],
      );
      expect(application.rows).toHaveLength(0);
    } else {
      if ("error" in result) throw result.error;
      expect(result.value.rowCount).toBe(1);
      await second.query("COMMIT");
      const application = await first.query(
        "SELECT status, status_before_cancellation FROM public.gig_applications WHERE id = $1::uuid",
        [applicationId],
      );
      expect(application.rows).toEqual([{ status: "cancelled", status_before_cancellation: "pending" }]);
    }
  } finally {
    await first.query("ROLLBACK").catch(() => undefined);
    if (pending) await pending.catch(() => undefined);
    await second.query("ROLLBACK").catch(() => undefined);
    await Promise.all(clients.map((client) => client.end()));
  }
}

beforeAll(async () => {
  prepared = await prepareMarketplaceRun(liveEnvironment, config.emails);
  runId = prepared.runId;
  identities = prepared.tokenProvider.identities;
  for (const role of roles) {
    const accounts = createAccountProfileStore(clientFor(role));
    const account = await accounts.getAccountById(identities[role].userId);
    if (!account || account.accountType !== role) {
      throw new Error(`The isolated ${role} identity must already have the matching account.`);
    }
  }
}, 180_000);

afterAll(async () => {
  if (prepared) await finishMarketplaceRun(liveEnvironment, prepared.runId, prepared.baseline);
});

describe("isolated Hasura marketplace permissions", () => {
  it("applies to a gig and carries the invited slot and fee into the booking", async () => {
    const event = newEvent();
    const applicationId = randomUUID();
    const promoter = storeFor("promoter");
    const band = storeFor("band");
    const venue = storeFor("venue");
    const terms = { type: "percentage_ticket_revenue" as const, percentage: 30, basis: "net" as const };

    await promoter.publish(event);
    await band.applyToGig(applicationId, event.id, "Test application");
    const application = (await band.getApplications()).find((row) => row.id === applicationId);
    expect(application).toMatchObject({ eventId: event.id, status: "pending" });
    expect(application).not.toHaveProperty("slotId");
    expect((await venue.getApplications()).some((row) => row.id === applicationId)).toBe(false);

    await promoter.inviteToSlot(applicationId, event.slots[0].id, terms);
    const invitation = (await band.getApplications()).find((row) => row.id === applicationId)?.invitation;
    expect(invitation).toMatchObject({ slotId: event.slots[0].id, offeredTerms: terms });
    await band.respondToInvitation(applicationId, "accept");
    expect((await band.getConfirmedBookings()).find((row) => row.eventId === event.id))
      .toMatchObject({ slotId: event.slots[0].id, financialTerms: terms });
  }, 180_000);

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
    const booking = (await band.getConfirmedBookings()).find((item) => item.eventId === event.id);
    if (!booking) throw new Error("Confirmed booking evidence could not be discovered.");
    await promoter.requestVenue(request, event.id, identities.venue.userId);
    await venue.respondToVenue(request, "accept");
    expect((await band.getConfirmedBookings()).find((row) => row.eventId === event.id))
      .toMatchObject({ status: "confirmed", venueId: identities.venue.userId });
    expect((await venue.getConfirmedBookings()).some((row) => row.eventId === event.id)).toBe(true);

    await promoter.cancel(event.id);
    expect((await band.getApplications()).find((row) => row.id === application))
      .toMatchObject({ status: "cancelled", statusBeforeCancellation: "accepted" });
    expect((await venue.getBookingHistory()).find((row) => row.eventId === event.id))
      .toMatchObject({ status: "cancelled", venueId: identities.venue.userId });
    expect((await venue.getConfirmedBookings()).some((row) => row.eventId === event.id)).toBe(false);
    expect((await venue.getVenueRequests()).find((row) => row.id === request))
      .toMatchObject({ status: "cancelled", statusBeforeCancellation: "accepted" });
    await expect(promoter.cancel(event.id)).rejects.toThrow();
    const lateApplication = randomUUID();
    await expect(band.applyToGig(lateApplication, event.id, "Too late")).rejects.toThrow();
    const lateRequest = randomUUID();
    await expect(promoter.requestVenue(lateRequest, event.id, identities.venue.userId)).rejects.toThrow();

    const another = { ...newEvent(), startsAt: event.startsAt };
    await promoter.publish(another);
    const anotherRequest = randomUUID();
    await promoter.requestVenue(anotherRequest, another.id, identities.venue.userId);
    await promoter.cancel(another.id);
  }, 180_000);

  it("supports event edits and completion, application declines, and private venue availability", async () => {
    const { event, application } = await fixture("application");
    const promoter = storeFor("promoter");
    const band = storeFor("band");
    const venue = storeFor("venue");
    const editedEvent = {
      ...event,
      title: `${event.title} edited`,
      description: "Updated test event",
      location: "Updated test location",
    };
    await promoter.edit(editedEvent);
    expect((await promoter.getEvents()).find((row) => row.id === event.id))
      .toMatchObject({ title: editedEvent.title, description: editedEvent.description });

    await band.applyToGig(application, event.id, "Decline-path test");
    await promoter.inviteToSlot(application, event.slots[0].id, event.slots[0].financialTerms);
    await band.respondToInvitation(application, "decline");
    expect((await promoter.getApplications()).find((row) => row.id === application))
      .toMatchObject({ status: "declined" });

    const availableDates = ["2040-01-02", "2040-01-03"];
    const diagnostic = new pg.Client({
      connectionString: liveEnvironment.HARMONISE_TEST_DATABASE_URL,
      ssl: { rejectUnauthorized: true },
      connectionTimeoutMillis: 10_000,
      statement_timeout: 15_000,
      query_timeout: 20_000,
    });
    await diagnostic.connect();
    try {
      await diagnostic.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      await diagnostic.query(
        "SELECT * FROM public.test_save_venue_availability($1::boolean, $2::date[], $3::json)",
        [true, availableDates, sessionArgument("venue")],
      );
      await diagnostic.query("ROLLBACK");
    } catch (error) {
      await diagnostic.query("ROLLBACK").catch(() => undefined);
      throw new Error(`Direct live venue availability call failed: ${error instanceof Error ? error.message : "unknown error"}`);
    } finally {
      await diagnostic.end();
    }
    try {
      await venue.saveVenueAvailability(identities.venue.userId, true, availableDates);
    } catch (error) {
      throw new Error(`Live venue availability mutation failed: ${error instanceof Error ? error.message : "unknown error"}`);
    }
    expect(await venue.getVenueAvailability(identities.venue.userId)).toEqual({
      venueId: identities.venue.userId,
      calendarEnabled: true,
      availableDates,
    });
    await expect(promoter.saveVenueAvailability(identities.venue.userId, false, []))
      .rejects.toThrow();

    const completed = {
      ...newEvent(),
      startsAt: new Date(Date.UTC(2001, 0, 1, 19)).toISOString(),
    };
    await promoter.publish(completed);
    await promoter.complete(completed.id);
    expect((await promoter.getEvents()).find((row) => row.id === completed.id))
      .toMatchObject({ status: "completed" });
  }, 180_000);

  it.each([true, false])("preserves event-first cancellation atomicity (cancel first: %s)", async (cancelFirst) => {
    await runCancellationRace(cancelFirst);
  }, 120_000);
});
