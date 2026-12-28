import React, { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { SharedReview } from "../backend/hasura/reviewStore";
import type { ConfirmedBooking, LiveEvent, LocalAccount, Reputation, ReviewRatings } from "../shared.types";
import type { createNativeBackend } from "./backend";
import { ReviewsScreen } from "./ReviewsScreen";

vi.mock("@react-navigation/native", () => ({ useIsFocused: () => true }));
vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ActivityIndicator: "ActivityIndicator",
  Button: "Button",
  ScrollView: "ScrollView",
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
  StyleSheet: { create: (styles: object) => styles },
}));

const band: LocalAccount = { id: "band", username: "Band", email: "band@example.test", accountType: "band" };
const promoter: LocalAccount = { id: "promoter", username: "Promoter", email: "promoter@example.test", accountType: "promoter" };
const venue: LocalAccount = { id: "venue", username: "Venue", email: "venue@example.test", accountType: "venue" };
const event: LiveEvent = {
  id: "event", promoterId: promoter.id, title: "Completed show", description: "Live",
  startsAt: "2000-01-01T19:00:00Z", location: "London", ticketPricePence: 0,
  capacity: 100, status: "completed", venueId: venue.id, slots: [],
};
const booking: ConfirmedBooking = {
  id: "booking", applicationId: "application", eventId: event.id, eventTitle: event.title,
  slotId: "slot", slotTitle: "Opening", promoterId: promoter.id, bandId: band.id, venueId: venue.id,
  bandName: "The Band", startsAt: event.startsAt, financialTerms: { type: "no_guarantee" },
  status: "confirmed", confirmedAt: event.startsAt,
};
const ratings: ReviewRatings = {
  reliability: 5, communication: 4, professionalism: 3,
  paymentReliability: 2, organisation: 1, fairness: 5,
};
const ratingLabels: Record<keyof ReviewRatings, string> = {
  reliability: "Reliability",
  communication: "Communication",
  professionalism: "Professionalism",
  paymentReliability: "Payment reliability",
  organisation: "Organisation",
  fairness: "Fairness",
};
const review: SharedReview = {
  id: "review", bookingId: booking.id, eventId: event.id, reviewerId: promoter.id,
  revieweeId: band.id, ratings, feedback: "Great event.", createdAt: event.startsAt,
};
const submittedReview: SharedReview = {
  id: "submitted-review", bookingId: booking.id, eventId: event.id, reviewerId: band.id,
  revieweeId: promoter.id, ratings, feedback: "Great event.", createdAt: event.startsAt,
};
type NativeBackend = ReturnType<typeof createNativeBackend>;
type Backend = Pick<NativeBackend, "marketplace" | "reviews" | "dashboard">;
const backend: Backend = {
  marketplace: {
    getEvents: vi.fn<() => Promise<LiveEvent[]>>(),
    getConfirmedBookings: vi.fn<() => Promise<ConfirmedBooking[]>>(),
  } as Backend["marketplace"],
  reviews: {
    getByReviewer: vi.fn<() => Promise<SharedReview[]>>(),
    getForProfile: vi.fn<() => Promise<SharedReview[]>>(),
    getReputationFor: vi.fn<() => Promise<Reputation>>(),
    submit: vi.fn<() => Promise<void>>(),
    submitVenueReview: vi.fn<() => Promise<void>>(),
  } as Backend["reviews"],
  dashboard: {
    getReputation: vi.fn<() => Promise<Reputation>>(),
  } as Backend["dashboard"],
};
let renderer: ReactTestRenderer | undefined;

beforeAll(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); });
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(backend.marketplace.getEvents).mockResolvedValue([event]);
  vi.mocked(backend.marketplace.getConfirmedBookings).mockResolvedValue([booking]);
  vi.mocked(backend.reviews.getByReviewer).mockResolvedValue([]);
  vi.mocked(backend.reviews.getForProfile).mockResolvedValue([review]);
  vi.mocked(backend.reviews.getReputationFor).mockResolvedValue({ average: 4.5, reviewCount: 2 });
  vi.mocked(backend.reviews.submit).mockResolvedValue(undefined);
  vi.mocked(backend.reviews.submitVenueReview).mockResolvedValue(undefined);
  vi.mocked(backend.dashboard.getReputation).mockResolvedValue({ average: 4.5, reviewCount: 2 });
});
afterEach(async () => {
  if (renderer) await act(async () => { renderer?.unmount(); });
  renderer = undefined;
});

async function renderScreen(account: LocalAccount): Promise<void> {
  await act(async () => { renderer = create(
    <ReviewsScreen account={account} backend={backend} />,
  ); });
}
function content(): string { return JSON.stringify(renderer?.toJSON()); }
async function enter(label: string, value: string): Promise<void> {
  await act(async () => {
    renderer?.root.findByProps({ accessibilityLabel: label }).props.onChangeText(value);
  });
}
async function press(title: string): Promise<void> {
  await act(async () => { renderer?.root.findByProps({ title }).props.onPress(); });
}

describe("native reviews and reputation", () => {
  it("shows received history and backend-derived reputation", async () => {
    await renderScreen(band);
    expect(content()).toContain("4.5 from 2 reviews");
    expect(content()).toContain("Great event.");
    expect(content()).toContain("19:00, Saturday 01/01/00");
    expect(backend.reviews.getForProfile).toHaveBeenCalledWith(band.id);
    expect(backend.reviews.getReputationFor).toHaveBeenCalledWith(band.id);
  });

  it.each([
    [band, "promoter"],
    [promoter, "The Band"],
    [venue, "promoter"],
  ] as const)("offers eligible completed-event reviews for the %s role", async (account, participant) => {
    await renderScreen(account);
    expect(content()).toContain(`Review ${participant}`);
    expect(content()).toContain("Reliability");
    expect(content()).toContain("Payment reliability");
    expect(content()).toContain("Organisation");
    expect(content()).toContain("Fairness");
  });

  it("submits a booking review and refreshes submitted and received information", async () => {
    await renderScreen(band);
    for (const field of Object.keys(ratingLabels) as (keyof ReviewRatings)[]) {
      await press(`${ratingLabels[field]} rating ${ratings[field]} for promoter`);
    }
    await enter("Written feedback for promoter", "A well-run event");
    await press("Submit review for promoter");
    expect(backend.reviews.submit).toHaveBeenCalledWith(
      booking.id, promoter.id, ratings, "A well-run event",
    );
    expect(content()).toContain("Review submitted");
    expect(backend.reviews.getByReviewer).toHaveBeenCalledTimes(2);
    expect(backend.reviews.getReputationFor).toHaveBeenCalledTimes(2);
  });

  it("uses the established event-anchored promoter–venue review workflow", async () => {
    vi.mocked(backend.marketplace.getConfirmedBookings).mockResolvedValue([]);
    await renderScreen(promoter);
    await enter("Written feedback for venue", "Venue review");
    for (const label of Object.values(ratingLabels)) await press(`${label} rating 5 for venue`);
    await press("Submit review for venue");
    expect(backend.reviews.submitVenueReview).toHaveBeenCalledWith(
      event.id, venue.id, expect.objectContaining({ reliability: 5 }), "Venue review",
    );
  });

  it("omits already submitted reviews and blocks self-review", async () => {
    vi.mocked(backend.reviews.getByReviewer).mockResolvedValue([
      submittedReview, { ...submittedReview, id: "submitted-venue", revieweeId: venue.id },
    ]);
    await renderScreen(band);
    expect(content()).not.toContain("Submit review for promoter");
    expect(content()).toContain("No eligible reviews to submit");
    vi.mocked(backend.reviews.getByReviewer).mockResolvedValue([]);
    await act(async () => { renderer?.root.findByProps({ title: "Refresh reviews" }).props.onPress(); });
    expect(content()).toContain("Review promoter");
  });

  it("does not offer a self-review for a completed event", async () => {
    const selfEvent = { ...event, promoterId: band.id, venueId: undefined };
    const selfBooking = { ...booking, promoterId: band.id, venueId: undefined };
    vi.mocked(backend.marketplace.getEvents).mockResolvedValue([selfEvent]);
    vi.mocked(backend.marketplace.getConfirmedBookings).mockResolvedValue([selfBooking]);
    await renderScreen(band);
    expect(content()).toContain("No eligible reviews to submit.");
    expect(content()).not.toContain("Submit review for band");
  });

  it("does not offer reviews before event completion or before the event date", async () => {
    vi.mocked(backend.marketplace.getEvents).mockResolvedValueOnce([{ ...event, status: "open" }]);
    await renderScreen(band);
    expect(content()).toContain("No eligible reviews to submit");
    await press("Refresh reviews");
    vi.mocked(backend.marketplace.getEvents).mockResolvedValue([{ ...event, startsAt: "2100-01-01T19:00:00Z" }]);
    await press("Refresh reviews");
    expect(content()).toContain("No eligible reviews to submit");
  });

  it("handles ineligible relationships, loading failures and retries", async () => {
    vi.mocked(backend.marketplace.getConfirmedBookings).mockResolvedValue([]);
    vi.mocked(backend.reviews.getByReviewer).mockRejectedValueOnce(new Error("Reviews unavailable"));
    vi.mocked(backend.marketplace.getEvents).mockResolvedValue([{ ...event, status: "open" }]);
    await renderScreen(venue);
    expect(content()).toContain("Reviews unavailable");
    await press("Retry reviews");
    expect(content()).toContain("No eligible reviews to submit");
  });

  it("validates ratings and feedback before submitting, and reports write failures", async () => {
    await renderScreen(band);
    await enter("Written feedback for promoter", " ");
    await press("Submit review for promoter");
    expect(backend.reviews.submit).not.toHaveBeenCalled();
    expect(content()).toContain("Choose a rating for each category");
    for (const label of [
      "Reliability", "Communication", "Professionalism", "Payment reliability", "Organisation", "Fairness",
    ]) await press(`${label} rating 5 for promoter`);
    await enter("Written feedback for promoter", " ");
    await press("Submit review for promoter");
    expect(backend.reviews.submit).not.toHaveBeenCalled();
    expect(content()).toContain("Write feedback before submitting");
    await enter("Written feedback for promoter", "Good");
    vi.mocked(backend.reviews.submit).mockRejectedValueOnce(new Error("Review write failed"));
    await press("Submit review for promoter");
    expect(content()).toContain("Review write failed");
    expect(content()).toContain("may have succeeded");
  });

  it("hides stale review data after account changes", async () => {
    let finish: ((reviews: SharedReview[]) => void) | undefined;
    vi.mocked(backend.reviews.getForProfile).mockReturnValueOnce(
      new Promise((resolve) => { finish = resolve; }),
    );
    await renderScreen(band);
    await act(async () => { renderer?.update(<ReviewsScreen account={venue} backend={backend} />); });
    await act(async () => { finish?.([review]); });
    expect(content()).not.toContain("Great event.");
  });
});
