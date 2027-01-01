// Live integration tests. Run only through npm run test:live.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { AccountType, LiveEvent, ReviewRatings } from "../../shared.types";
import { createEventBookingStore } from "./eventBookingStore";
import { createClerkTokenSource } from "./clerkTokens";
import { createHasuraClient } from "./hasuraClient";
import { readLiveTestConfig, readLiveTestEnvironment } from "./liveTestConfig";
import { refuseUnpreparedLiveTests } from "./isolatedTestGuard";
import { finishMarketplaceRun, prepareMarketplaceRun } from "./marketplaceRunLifecycle";
import type { PreparedMarketplaceRun } from "./marketplaceRunLifecycle";
import type { SessionBinding } from "./marketplaceSessions";
import { createSharedTicketStore } from "./ticketStore";
import { createSharedReviewStore } from "./reviewStore";

refuseUnpreparedLiveTests();
const liveEnvironment = readLiveTestEnvironment((path) => readFileSync(path, "utf8"));
const config = readLiveTestConfig(liveEnvironment);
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

function bookingStore(role: AccountType) {
  return createEventBookingStore(clientFor(role), { testOnly: true });
}

function ticketStore(role: AccountType) {
  return createSharedTicketStore(clientFor(role));
}

function anonymousTicketStore() {
  return createSharedTicketStore(createHasuraClient({
    endpoint: config.endpoint,
    getAccessToken: async () => null,
    allowAnonymous: true,
  }));
}

function reviewStore(role: AccountType) {
  return createSharedReviewStore(clientFor(role));
}

function anonymousReviewStore() {
  return createSharedReviewStore(createHasuraClient({
    endpoint: config.endpoint,
    getAccessToken: async () => null,
    allowAnonymous: true,
  }));
}

async function submitReview(
  role: AccountType,
  anchor: { bookingId: string } | { eventId: string },
  revieweeId: string,
  ratings: ReviewRatings,
  feedback: string,
) {
  const operation = "bookingId" in anchor ? "test_submit_review" : "test_submit_venue_review";
  return clientFor(role).request(`
    mutation Review($args: ${operation}_args!) {
      ${operation}(args: $args) { id }
    }
  `, { args: {
    ...("bookingId" in anchor
      ? { requested_booking_id: anchor.bookingId }
      : { requested_event_id: anchor.eventId }),
    requested_reviewee_id: revieweeId,
    rating_reliability: ratings.reliability,
    rating_communication: ratings.communication,
    rating_professionalism: ratings.professionalism,
    rating_payment_reliability: ratings.paymentReliability,
    rating_organisation: ratings.organisation,
    rating_fairness: ratings.fairness,
    written_feedback: feedback,
  } });
}

function event(startsAt: string): LiveEvent {
  if (!runId) throw new Error("A verified marketplace run is required.");
  return {
    id: randomUUID(),
    promoterId: identities.promoter.userId,
    title: `Harmonise live ticket/review ${runId}`,
    description: "Run-owned live verification",
    startsAt,
    location: "Test location",
    ticketPricePence: 0,
    capacity: 10,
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

beforeAll(async () => {
  prepared = await prepareMarketplaceRun(liveEnvironment, config.emails);
  runId = prepared.runId;
  identities = prepared.tokenProvider.identities;
}, 180_000);

afterAll(async () => {
  if (prepared) await finishMarketplaceRun(liveEnvironment, prepared.runId, prepared.baseline);
});

describe("live ticket and review verification", () => {
  it("creates ticket types, reserves idempotently, rejects overselling and isolates attendee reads", async () => {
    const selected = event("2040-06-01T19:00:00Z");
    await bookingStore("promoter").publish(selected);

    const typeId = randomUUID();
    await clientFor("promoter").request(`
      mutation CreateTicket($args: test_create_ticket_type_args!) {
        test_create_ticket_type(args: $args) { id }
      }
    `, { args: {
      requested_type_id: typeId,
      requested_event_id: selected.id,
      ticket_name: "Live test ticket",
      ticket_price: 1200,
      ticket_quantity: 4,
      ticket_description: "Run-owned live ticket",
    } });

    expect(await anonymousTicketStore().getInventory(selected.id))
      .toMatchObject([{ id: typeId, remaining: 4 }]);

    const reservationId = randomUUID();
    await clientFor("band").request(`
      mutation Reserve($args: test_reserve_tickets_args!) {
        test_reserve_tickets(args: $args) { id }
      }
    `, { args: {
      requested_reservation_id: reservationId,
      requested_type_id: typeId,
      requested_quantity: 2,
      requested_name: "Live Test Band",
      requested_email: "band-live-reservation@example.test",
    } });
    await clientFor("band").request(`
      mutation Reserve($args: test_reserve_tickets_args!) {
        test_reserve_tickets(args: $args) { id }
      }
    `, { args: {
      requested_reservation_id: reservationId,
      requested_type_id: typeId,
      requested_quantity: 2,
      requested_name: "Live Test Band",
      requested_email: "band-live-reservation@example.test",
    } });

    await expect(ticketStore("promoter").getInventory(selected.id))
      .resolves.toMatchObject([{ reservedQuantity: 2, remaining: 2 }]);
    await expect(clientFor("band").request(`
      mutation Oversell($args: test_reserve_tickets_args!) {
        test_reserve_tickets(args: $args) { id }
      }
    `, { args: {
      requested_reservation_id: randomUUID(),
      requested_type_id: typeId,
      requested_quantity: 3,
      requested_name: "Live Test Band",
      requested_email: "oversell-live-reservation@example.test",
    } })).rejects.toThrow();

    const promoterReservations = await ticketStore("promoter").getReservations(selected.id);
    expect(promoterReservations).toHaveLength(1);
    expect(promoterReservations[0]).toMatchObject({
      id: reservationId,
      quantity: 2,
      attendeeName: "Live Test Band",
      attendeeEmail: "band-live-reservation@example.test",
    });
    const freshPromoter = await createClerkTokenSource(config.clerkSecretKey)
      .mintActive(config.emails.promoter);
    try {
      expect(freshPromoter.userId).toBe(identities.promoter.userId);
      const freshStore = createSharedTicketStore(createHasuraClient({
        endpoint: config.endpoint,
        getAccessToken: async () => freshPromoter.token,
      }));
      await expect(freshStore.getReservations(selected.id))
        .resolves.toEqual(promoterReservations);
    } finally {
      await freshPromoter.revoke();
    }
    await expect(ticketStore("band").getReservations(selected.id)).resolves.toEqual([]);
    await expect(ticketStore("venue").getReservations(selected.id)).resolves.toEqual([]);
  }, 180_000);

  it("prevents competing live reservations from overselling the same ticket type", async () => {
    const selected = event("2040-06-02T19:00:00Z");
    await bookingStore("promoter").publish(selected);
    const typeId = randomUUID();
    const preflightTypeId = randomUUID();
    const createTicket = (id: string, name: string, quantity: number) => clientFor("promoter").request(`
      mutation CreateTicket($args: test_create_ticket_type_args!) {
        test_create_ticket_type(args: $args) { id }
      }
    `, { args: {
      requested_type_id: id,
      requested_event_id: selected.id,
      ticket_name: name,
      ticket_price: 1000,
      ticket_quantity: quantity,
      ticket_description: "",
    } });
    await createTicket(preflightTypeId, "Preflight ticket", 2);
    await createTicket(typeId, "Concurrent test ticket", 3);
    const reserve = (role: "band" | "venue", ticketTypeId: string, quantity: number) =>
      clientFor(role).request(`
        mutation Reserve($args: test_reserve_tickets_args!) {
          test_reserve_tickets(args: $args) { id }
        }
      `, { args: {
        requested_reservation_id: randomUUID(),
        requested_type_id: ticketTypeId,
        requested_quantity: quantity,
        requested_name: `Live ${role}`,
        requested_email: `${role}-concurrency@example.test`,
      } });
    await reserve("band", preflightTypeId, 1);
    await reserve("venue", preflightTypeId, 1);
    const attempts = await Promise.allSettled((["band", "venue"] as const).map((role) =>
      reserve(role, typeId, 2),
    ));
    expect(attempts.filter((attempt) => attempt.status === "fulfilled")).toHaveLength(1);
    const rejected = attempts.filter((attempt) => attempt.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(Error);
    const inventory = await ticketStore("promoter").getInventory(selected.id);
    expect(inventory.find((ticket) => ticket.id === typeId))
      .toMatchObject({ reservedQuantity: 2, remaining: 1 });
    expect(await ticketStore("promoter").getReservations(selected.id)).toHaveLength(3);
  }, 180_000);

  it("verifies eligibility, reciprocal reviews, reputation and cross-account restrictions", async () => {
    const selected = event("2001-01-01T19:00:00Z");
    await bookingStore("promoter").publish(selected);
    const applicationId = randomUUID();
    await bookingStore("band").applyToGig(applicationId, selected.id, "Live review test");
    await bookingStore("promoter").inviteToSlot(applicationId, selected.slots[0].id, selected.slots[0].financialTerms);
    await bookingStore("band").respondToInvitation(applicationId, "accept");

    const requestId = randomUUID();
    await bookingStore("promoter").requestVenue(requestId, selected.id, identities.venue.userId);
    await bookingStore("venue").respondToVenue(requestId, "accept");

    const booking = (await bookingStore("band").getConfirmedBookings())
      .find((item) => item.eventId === selected.id);
    if (!booking) throw new Error("Confirmed booking evidence could not be discovered.");

    await expect(submitReview("band",
      { bookingId: booking.id }, identities.promoter.userId,
      allRatings(5), "Premature review",
    )).rejects.toThrow();

    await bookingStore("promoter").complete(selected.id);

    await submitReview("band", { bookingId: booking.id }, identities.promoter.userId, allRatings(5), "Excellent promoter.");
    await expect(submitReview("band",
      { bookingId: booking.id }, identities.promoter.userId, allRatings(4), "Duplicate review.",
    )).rejects.toThrow();
    await submitReview("promoter", { bookingId: booking.id }, identities.band.userId, allRatings(4), "Reliable band.");
    await submitReview("promoter", { eventId: selected.id }, identities.venue.userId, allRatings(5), "Great venue.");
    await submitReview("venue", { eventId: selected.id }, identities.promoter.userId, allRatings(3), "Clear communication.");

    await expect(submitReview("band",
      { bookingId: booking.id }, "unrelated-user", allRatings(5), "Unrelated review.",
    )).rejects.toThrow();

    for (const role of ["band", "promoter", "venue"] as const) {
      const profileId = identities[role].userId;
      const history = await anonymousReviewStore().getForProfile(profileId);
      expect(history.some((review) => review.eventId === selected.id)).toBe(true);
      const average = Math.round(history.reduce((sum, review) =>
        sum + Object.values(review.ratings).reduce((total, rating) => total + rating, 0) / 6, 0
      ) / history.length * 10) / 10;
      await expect(anonymousReviewStore().getReputationFor(profileId))
        .resolves.toEqual({ reviewCount: history.length, average });
    }
    expect((await reviewStore("venue").getByReviewer(identities.venue.userId))
      .some((review) => review.eventId === selected.id)).toBe(true);
  }, 180_000);
});

function allRatings(value: number): ReviewRatings {
  return {
    reliability: value,
    communication: value,
    professionalism: value,
    paymentReliability: value,
    organisation: value,
    fairness: value,
  };
}
