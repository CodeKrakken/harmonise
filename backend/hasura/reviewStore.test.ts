import { describe, expect, it, vi } from "vitest";
import type { HasuraClient } from "./hasuraClient";
import { createSharedReviewStore } from "./reviewStore";

const row = {
  id: "review", booking_id: "booking", event_id: "event", reviewer_id: "band",
  reviewee_id: "promoter", reliability: 5, communication: 4,
  professionalism: 3, payment_reliability: 2, organisation: 1,
  fairness: 5, feedback: "Great show.", created_at: "2020-01-01T10:00:00Z",
};

function clientFor(response: unknown) {
  const request = vi.fn(async (_query: string, _variables?: Record<string, unknown>) => response);
  const client: HasuraClient = {
    request: async <T,>(query: string, variables?: Record<string, unknown>) =>
      await request(query, variables) as T,
  };
  return { client, request };
}

describe("shared review store", () => {
  it("reads public reviews for a profile without trusting unrelated results", async () => {
    const { client, request } = clientFor({ reviews: [row] });
    await expect(createSharedReviewStore(client).getForProfile("promoter"))
      .resolves.toEqual([{
        id: "review", eventId: "event", reviewerId: "band",
        revieweeId: "promoter", feedback: "Great show.",
        createdAt: "2020-01-01T10:00:00Z",
        ratings: {
          reliability: 5, communication: 4, professionalism: 3,
          paymentReliability: 2, organisation: 1, fairness: 5,
        },
      }]);
    expect(request.mock.calls[0][1]).toEqual({ profileId: "promoter" });
    const unrelated = clientFor({ reviews: [{ ...row, reviewee_id: "venue" }] });
    await expect(createSharedReviewStore(unrelated.client).getForProfile("promoter"))
      .rejects.toThrow("invalid review data");
  });

  it("reads public review history without requiring private booking identifiers", async () => {
    const publicReview: Record<string, unknown> = { ...row };
    delete publicReview.booking_id;
    const { client, request } = clientFor({ reviews: [publicReview] });

    await expect(createSharedReviewStore(client).getForProfile("promoter"))
      .resolves.toMatchObject([{ id: "review", eventId: "event" }]);
    expect(request.mock.calls[0][0]).not.toContain("booking_id");
  });

  it("reads submitted reviews for the current participant", async () => {
    const { client, request } = clientFor({ reviews: [row] });
    await expect(createSharedReviewStore(client).getByReviewer("band"))
      .resolves.toHaveLength(1);
    expect(request.mock.calls[0][1]).toEqual({ reviewerId: "band" });
    const unrelated = clientFor({ reviews: [{ ...row, reviewer_id: "other" }] });
    await expect(createSharedReviewStore(unrelated.client).getByReviewer("band"))
      .rejects.toThrow("invalid review data");
    await expect(createSharedReviewStore(clientFor({ reviews: null }).client).getByReviewer("band"))
      .rejects.toThrow("invalid review data");
  });

  it("reads venue-only reviews and submits event-anchored reviews", async () => {
    const ratings = { reliability: 5, communication: 4, professionalism: 3,
      paymentReliability: 2, organisation: 1, fairness: 5 };
    const read = clientFor({ reviews: [{ ...row, booking_id: null }] });
    const reviews = await createSharedReviewStore(read.client).getByReviewer("band");
    expect(reviews).toMatchObject([{ eventId: "event" }]);
    expect(reviews[0].bookingId).toBeUndefined();
    const write = clientFor({ submit_venue_review: [{ id: "review" }] });
    await createSharedReviewStore(write.client).submitVenueReview("event", "venue", ratings, "Good");
    expect(write.request.mock.calls[0][1]).toEqual({ args: {
      requested_event_id: "event", requested_reviewee_id: "venue",
      rating_reliability: 5, rating_communication: 4, rating_professionalism: 3,
      rating_payment_reliability: 2, rating_organisation: 1, rating_fairness: 5, written_feedback: "Good",
    } });
  });

  it("rejects malformed or incomplete review data", async () => {
    for (const response of [
      null, { reviews: null }, { reviews: [null] },
      { reviews: [{ ...row, id: "" }] },
      { reviews: [{ ...row, feedback: " " }] },
      { reviews: [{ ...row, created_at: "invalid" }] },
      { reviews: [{ ...row, fairness: 2.5 }] },
      { reviews: [{ ...row, communication: 6 }] },
    ]) {
      await expect(createSharedReviewStore(clientFor(response).client).getForProfile("promoter"))
        .rejects.toThrow("invalid review data");
    }
  });

  it("reads calculated reputation, including profiles with no reviews", async () => {
    const { client, request } = clientFor({
      review_reputation: [{ profile_id: "promoter", review_count: "2", average: "3.5" }],
    });
    await expect(createSharedReviewStore(client).getReputationFor("promoter"))
      .resolves.toEqual({ reviewCount: 2, average: 3.5 });
    expect(request.mock.calls[0][1]).toEqual({ profileId: "promoter" });
    await expect(createSharedReviewStore(clientFor({ review_reputation: [] }).client)
      .getReputationFor("promoter")).resolves.toEqual({ reviewCount: 0, average: 0 });
  });

  it("rejects inconsistent reputation results", async () => {
    for (const rows of [
      null, [{ profile_id: "other", review_count: 1, average: 5 }],
      [{ profile_id: "promoter", review_count: 0, average: 5 }],
      [{ profile_id: "promoter", review_count: 1, average: 6 }],
      [{ profile_id: "promoter", review_count: 1, average: "not a number" }],
      [{ profile_id: "promoter", review_count: "1.5", average: 2 }],
      [{ profile_id: "promoter", review_count: 1, average: 2 },
        { profile_id: "promoter", review_count: 1, average: 2 }],
    ]) {
      await expect(createSharedReviewStore(clientFor({ review_reputation: rows }).client)
        .getReputationFor("promoter")).rejects.toThrow("invalid review data");
    }
  });

  it("submits ratings using the session identity rather than a caller-supplied reviewer", async () => {
    const { client, request } = clientFor({ submit_review: [{ id: "review" }] });
    await createSharedReviewStore(client).submit("booking", "promoter", {
      reliability: 5, communication: 4, professionalism: 3,
      paymentReliability: 2, organisation: 1, fairness: 5,
    }, "Great show.");
    expect(request.mock.calls[0][1]).toEqual({ args: {
      requested_booking_id: "booking", requested_reviewee_id: "promoter",
      rating_reliability: 5, rating_communication: 4, rating_professionalism: 3,
      rating_payment_reliability: 2, rating_organisation: 1, rating_fairness: 5,
      written_feedback: "Great show.",
    } });
  });

  it("reports an uncertain outcome when a mutation response is malformed", async () => {
    for (const response of [null, {}, { submit_review: [] }, { submit_review: [{ id: "" }] }]) {
      await expect(createSharedReviewStore(clientFor(response).client).submit(
        "booking", "promoter",
        { reliability: 5, communication: 4, professionalism: 3,
          paymentReliability: 2, organisation: 1, fairness: 5 },
        "Great show.",
      )).rejects.toThrow("may have succeeded");
    }
  });
});
