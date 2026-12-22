import { isObject } from "../../shared.functions";
import type { Reputation, ReviewRatings } from "../../shared.types";
import type { HasuraClient } from "./hasuraClient";

type SharedReview = {
  id: string;
  bookingId?: string;
  eventId: string;
  reviewerId: string;
  revieweeId: string;
  ratings: ReviewRatings;
  feedback: string;
  createdAt: string;
};

const INVALID_DATA = "Hasura returned invalid review data.";
const INVALID_MUTATION = "Hasura returned an invalid review response. " +
  "The review may have succeeded; refresh before retrying.";
const PROFILE_REVIEW_FIELDS = `
  id event_id reviewer_id reviewee_id reliability communication
  professionalism payment_reliability organisation fairness feedback created_at
`;
const REVIEW_FIELDS = `
  id booking_id event_id reviewer_id reviewee_id reliability communication
  professionalism payment_reliability organisation fairness feedback created_at
`;

function record(value: unknown): Record<string, unknown> {
  if (!isObject(value) || Array.isArray(value)) {
    throw new Error(INVALID_DATA);
  }
  return value;
}

function nonempty(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(INVALID_DATA);
  }
  return value;
}

function rating(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 5) {
    throw new Error(INVALID_DATA);
  }
  return value;
}

function reviewFromRow(value: unknown, includeBookingId: boolean): SharedReview {
  const row = record(value);
  const createdAt = nonempty(row.created_at);
  if (!Number.isFinite(Date.parse(createdAt))) {
    throw new Error(INVALID_DATA);
  }
  return {
    id: nonempty(row.id),
    ...(includeBookingId && row.booking_id !== null
      ? { bookingId: nonempty(row.booking_id) }
      : {}),
    eventId: nonempty(row.event_id),
    reviewerId: nonempty(row.reviewer_id),
    revieweeId: nonempty(row.reviewee_id),
    ratings: {
      reliability: rating(row.reliability),
      communication: rating(row.communication),
      professionalism: rating(row.professionalism),
      paymentReliability: rating(row.payment_reliability),
      organisation: rating(row.organisation),
      fairness: rating(row.fairness),
    },
    feedback: nonempty(row.feedback),
    createdAt,
  };
}

function numeric(value: unknown): number {
  if (typeof value === "number") {
    return value;
  }
  if (typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value)) {
    return Number(value);
  }
  throw new Error(INVALID_DATA);
}

function createSharedReviewStore(client: HasuraClient, options: { testOnly?: boolean } = {}) {
  async function getForProfile(profileId: string): Promise<SharedReview[]> {
    const response = record(await client.request<unknown>(`
      query ProfileReviews($profileId: String!) {
        reviews(where: {reviewee_id: {_eq: $profileId}}, order_by: {created_at: desc}) {
          ${PROFILE_REVIEW_FIELDS}
        }
      }
    `, { profileId }));
    if (!Array.isArray(response.reviews)) {
      throw new Error(INVALID_DATA);
    }
    const reviews = response.reviews.map((row) => reviewFromRow(row, false));
    if (reviews.some((review) => review.revieweeId !== profileId)) {
      throw new Error(INVALID_DATA);
    }
    return reviews;
  }

  async function getByReviewer(reviewerId: string): Promise<SharedReview[]> {
    const response = record(await client.request<unknown>(`
      query SubmittedReviews($reviewerId: String!) {
        reviews(where: {reviewer_id: {_eq: $reviewerId}}) {
          ${REVIEW_FIELDS}
        }
      }
    `, { reviewerId }));
    if (!Array.isArray(response.reviews)) {
      throw new Error(INVALID_DATA);
    }
    const reviews = response.reviews.map((row) => reviewFromRow(row, true));
    if (reviews.some((review) => review.reviewerId !== reviewerId)) {
      throw new Error(INVALID_DATA);
    }
    return reviews;
  }

  async function getReputationFor(profileId: string): Promise<Reputation> {
    const response = record(await client.request<unknown>(`
      query ReviewReputation($profileId: String!) {
        review_reputation(where: {profile_id: {_eq: $profileId}}) {
          profile_id review_count average
        }
      }
    `, { profileId }));
    if (!Array.isArray(response.review_reputation) || response.review_reputation.length > 1) {
      throw new Error(INVALID_DATA);
    }
    if (response.review_reputation.length === 0) {
      return { average: 0, reviewCount: 0 };
    }
    const row = record(response.review_reputation[0]);
    const reviewCount = numeric(row.review_count);
    const average = numeric(row.average);
    if (row.profile_id !== profileId || !Number.isSafeInteger(reviewCount) ||
      reviewCount < 1 || !Number.isFinite(average) || average < 1 || average > 5) {
      throw new Error(INVALID_DATA);
    }
    return { reviewCount, average };
  }

  async function submitReview(
    anchor: { bookingId: string } | { eventId: string },
    revieweeId: string,
    ratings: ReviewRatings,
    feedback: string,
  ): Promise<void> {
    const operation = "bookingId" in anchor ? "submit_review" : "submit_venue_review";
    const functionName = options.testOnly ? `test_${operation}` : operation;
    const response = await client.request<unknown>(`
      mutation ${operation}($args: ${functionName}_args!) {
        ${options.testOnly ? `${operation}: ` : ""}${functionName}(args: $args) { id }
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
    if (!isObject(response) || !Array.isArray(response[operation]) ||
      response[operation].length !== 1 || !isObject(response[operation][0]) ||
      typeof response[operation][0].id !== "string" || !response[operation][0].id.trim()) {
      throw new Error(INVALID_MUTATION);
    }
  }

  return {
    getForProfile, getByReviewer, getReputationFor,
    submit: (bookingId: string, revieweeId: string, ratings: ReviewRatings, feedback: string) =>
      submitReview({ bookingId }, revieweeId, ratings, feedback),
    submitVenueReview: (eventId: string, revieweeId: string, ratings: ReviewRatings, feedback: string) =>
      submitReview({ eventId }, revieweeId, ratings, feedback),
  };
}

export { createSharedReviewStore };
export type { SharedReview };
