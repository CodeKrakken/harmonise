// Runs only against the verified test Hasura, Clerk Development and Neon services.
import { randomInt, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { AccountType, LiveEvent } from "../../shared.types";
import { createAccountProfileStore } from "./accountProfileStore";
import { createEventBookingStore } from "./eventBookingStore";
import { createHasuraClient } from "./hasuraClient";
import { loadLiveTestConfig } from "./liveTestConfig";
import { refuseUnpreparedLiveTests } from "./isolatedTestGuard";
import { journalMarketplaceMutation } from "./marketplaceRunJournal";
import { readLedger } from "./disposableLedger";
import { createMarketplaceTokenProvider, requireVerifiedMarketplaceProvenance } from "./marketplaceSessions";
import type { SessionBinding } from "./marketplaceSessions";
import { verifyMarketplaceEnrollment } from "./marketplaceEnrollmentReadback";

refuseUnpreparedLiveTests();
const config = loadLiveTestConfig((path) => readFileSync(path, "utf8"));
const roles: AccountType[] = ["band", "promoter", "venue"];
let identities: Record<AccountType, SessionBinding>;
let tokenProvider: Awaited<ReturnType<typeof createMarketplaceTokenProvider>>;
const ledgerPath = process.env.HARMONISE_DISPOSABLE_LEDGER_PATH ?? "";
let runId: string | undefined;
const createdEventIds = new Set<string>();
const createdRecordIds: { table: "events" | "performance_slots" | "gig_applications" | "confirmed_bookings" | "venue_booking_requests"; id: string }[] = [];

function clientFor(role: AccountType) {
  return createHasuraClient({
    endpoint: config.endpoint,
    getAccessToken: async () => {
      if (!tokenProvider) throw new Error("Controlled session token is unavailable.");
      return tokenProvider.getAccessToken(role);
    },
  });
}

function storeFor(role: AccountType) {
  return createEventBookingStore(clientFor(role), { testOnly: true });
}

function newEvent(): LiveEvent {
  if (!runId) throw new Error("A private run ledger is required.");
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
  await journalMarketplaceMutation(ledgerPath, "publish", `publish:${event.id}`, [event.id, event.slots[0].id],
    () => storeFor("promoter").publish(event),
    () => [
      { kind: "record", table: "events", id: event.id, parents: [] },
      { kind: "record", table: "performance_slots", id: event.slots[0].id, parents: [event.id] },
    ]);
  createdEventIds.add(event.id);
  createdRecordIds.push({ table: "events", id: event.id });
  createdRecordIds.push({ table: "performance_slots", id: event.slots[0].id });
  if (kind === "invitation") {
    await journalMarketplaceMutation(ledgerPath, "apply", `apply:${application}`, [application],
      () => storeFor("band").apply(application, event.slots[0].id, "Test application"),
      () => [{ kind: "record", table: "gig_applications", id: application, parents: [event.id, event.slots[0].id] }]);
    createdRecordIds.push({ table: "gig_applications", id: application });
    await journalMarketplaceMutation(ledgerPath, "invite", `invite:${application}`, [application],
      () => storeFor("promoter").invite(application), () => []);
  }
  if (kind === "venue") {
    await journalMarketplaceMutation(ledgerPath, "request_venue", `request-venue:${request}`, [request],
      () => storeFor("promoter").requestVenue(request, event.id, identities.venue.userId),
      () => [{ kind: "record", table: "venue_booking_requests", id: request, parents: [event.id, identities.venue.userId] }]);
    createdRecordIds.push({ table: "venue_booking_requests", id: request });
  }
  return { event, application, request };
}

beforeAll(async () => {
  if (!ledgerPath) throw new Error("A private run ledger is required.");
  const { header } = readLedger(ledgerPath);
  runId = header.runId;
  const evidence = header.target.identity;
  if (!evidence || roles.some((role) => !header.protectedUsers.some((user) =>
    user.id === evidence.accounts[role] && user.email.toLowerCase() === config.emails[role].toLowerCase()))) {
    throw new Error("Controlled account baseline is missing or mismatched.");
  }
  requireVerifiedMarketplaceProvenance();
  tokenProvider = await createMarketplaceTokenProvider({
    sessionIds: {
      band: process.env.HARMONISE_TEST_BAND_SESSION_ID ?? "",
      promoter: process.env.HARMONISE_TEST_PROMOTER_SESSION_ID ?? "",
      venue: process.env.HARMONISE_TEST_VENUE_SESSION_ID ?? "",
    },
    emails: config.emails,
    secretKey: config.clerkSecretKey,
    instanceId: evidence.clerk.instanceId,
  }, (sessions) => verifyMarketplaceEnrollment(process.env, header.runId, sessions));
  identities = tokenProvider.identities;
  for (const role of roles) {
    const accounts = createAccountProfileStore(clientFor(role));
    const account = await accounts.getAccountById(identities[role].userId);
    if (!account || account.accountType !== role) {
      throw new Error(`The isolated ${role} identity must already have the matching account.`);
    }
  }
}, 120_000);

afterAll(() => {
  if (createdEventIds.size > 0 || createdRecordIds.length > 0 ||
      (ledgerPath && readLedger(ledgerPath).entries.some((entry) => entry.kind === "operation"))) {
    throw new Error("Run cleanup incomplete: automatic cleanup requires verified persisted provenance.");
  }
});
describe("isolated Hasura marketplace permissions", () => {
  it("shares published events, preserves participant history and denies unauthorized writes", async () => {
    const { event, application, request } = await fixture("invitation");
    const promoter = storeFor("promoter");
    const band = storeFor("band");
    const venue = storeFor("venue");
    expect((await band.getEvents()).some((row) => row.id === event.id)).toBe(true);
    expect((await venue.getApplications()).some((row) => row.id === application)).toBe(false);
    await expect(journalMarketplaceMutation(ledgerPath, "cancel", `unauthorized-cancel:${event.id}`, [event.id],
      () => band.cancel(event.id), () => [])).rejects.toThrow();
    await journalMarketplaceMutation(ledgerPath, "respond_invitation", `accept:${application}`, [application],
      () => band.respondToInvitation(application, "accept"),
      async () => {
        const booking = (await band.getConfirmedBookings()).find((item) => item.eventId === event.id);
        if (!booking) throw new Error("Confirmed booking evidence could not be discovered.");
        createdRecordIds.push({ table: "confirmed_bookings", id: booking.id });
        return [{ kind: "record", table: "confirmed_bookings", id: booking.id,
          parents: [application, event.id, event.slots[0].id] }];
      });
    expect((await venue.getBookingHistory()).some((row) => row.eventId === event.id)).toBe(false);
    await journalMarketplaceMutation(ledgerPath, "request_venue", `request-venue:${request}`, [request],
      () => promoter.requestVenue(request, event.id, identities.venue.userId),
      () => [{ kind: "record", table: "venue_booking_requests", id: request,
        parents: [event.id, identities.venue.userId] }]);
    await journalMarketplaceMutation(ledgerPath, "respond_venue", `respond-venue:${request}:accept`, [request],
      () => venue.respondToVenue(request, "accept"), () => []);
    expect((await band.getConfirmedBookings()).find((row) => row.eventId === event.id))
      .toMatchObject({ status: "confirmed", venueId: identities.venue.userId });
    expect((await venue.getConfirmedBookings()).some((row) => row.eventId === event.id)).toBe(true);

    await journalMarketplaceMutation(ledgerPath, "cancel", `cancel:${event.id}`, [event.id],
      () => promoter.cancel(event.id), () => []);
    expect((await band.getApplications()).find((row) => row.id === application))
      .toMatchObject({ status: "cancelled", statusBeforeCancellation: "accepted" });
    expect((await venue.getBookingHistory()).find((row) => row.eventId === event.id))
      .toMatchObject({ status: "cancelled", venueId: identities.venue.userId });
    expect((await venue.getConfirmedBookings()).some((row) => row.eventId === event.id)).toBe(false);
    expect((await venue.getVenueRequests()).find((row) => row.id === request))
      .toMatchObject({ status: "cancelled", statusBeforeCancellation: "accepted" });
    await expect(journalMarketplaceMutation(ledgerPath, "cancel", `second-cancel:${event.id}`, [event.id],
      () => promoter.cancel(event.id), () => [])).rejects.toThrow();
    const lateApplication = randomUUID();
    await expect(journalMarketplaceMutation(ledgerPath, "apply", `late-apply:${lateApplication}`, [lateApplication],
      () => band.apply(lateApplication, event.slots[0].id, "Too late"), () => [])).rejects.toThrow();
    const lateRequest = randomUUID();
    await expect(journalMarketplaceMutation(ledgerPath, "request_venue", `late-request:${lateRequest}`, [lateRequest],
      () => promoter.requestVenue(lateRequest, event.id, identities.venue.userId), () => [])).rejects.toThrow();
    const another = { ...newEvent(), startsAt: event.startsAt };
    const anotherRequest = randomUUID();
    await journalMarketplaceMutation(ledgerPath, "publish", `publish:${another.id}`, [another.id, another.slots[0].id],
      () => promoter.publish(another),
      () => [
        { kind: "record", table: "events", id: another.id, parents: [] },
        { kind: "record", table: "performance_slots", id: another.slots[0].id, parents: [another.id] },
      ]);
    createdEventIds.add(another.id);
    createdRecordIds.push({ table: "events", id: another.id });
    createdRecordIds.push({ table: "performance_slots", id: another.slots[0].id });
    await journalMarketplaceMutation(ledgerPath, "request_venue", `request-venue:${anotherRequest}`, [anotherRequest],
      () => promoter.requestVenue(anotherRequest, another.id, identities.venue.userId),
      () => [{ kind: "record", table: "venue_booking_requests", id: anotherRequest,
        parents: [another.id, identities.venue.userId] }]);
    createdRecordIds.push({ table: "venue_booking_requests", id: anotherRequest });
    await journalMarketplaceMutation(ledgerPath, "cancel", `cancel:${another.id}`, [another.id],
      () => promoter.cancel(another.id), () => []);
  }, 180_000);
});
