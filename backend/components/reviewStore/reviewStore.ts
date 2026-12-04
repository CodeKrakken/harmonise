import { createApplicationStore } from "../applicationStore/applicationStore";
import { createEventStore } from "../eventStore/eventStore";
import { createVenueBookingStore } from "../venueBookingStore/venueBookingStore";
import type {
  LocalAccount,
  Reputation,
  Review,
  ReviewRatings,
} from "../../../shared.types";

const STORAGE_KEY = "live-music-reviews";
const ratingFields: (keyof ReviewRatings)[] = [
  "reliability",
  "communication",
  "professionalism",
  "paymentReliability",
  "organisation",
  "fairness",
];

type ReviewStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

type ReviewSubmission = {
  bookingId: string;
  reviewer: LocalAccount;
  revieweeId: string;
  ratings: ReviewRatings;
  feedback: string;
};

type ReviewStore = {
  getAll: () => Review[];
  getForProfile: (profileId: string) => Review[];
  getReputationFor: (profileId: string) => Reputation;
  submit: (submission: ReviewSubmission) => Review;
};

function isObject(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isTimestamp(value: unknown): value is string {
  return (
    typeof value === "string" &&
    Number.isFinite(Date.parse(value))
  );
}

function isReviewRatings(
  value: unknown,
): value is ReviewRatings {
  return (
    isObject(value) &&
    ratingFields.every((field) => {
      const rating = value[field];

      return (
        typeof rating === "number" &&
        Number.isInteger(rating) &&
        rating >= 1 &&
        rating <= 5
      );
    })
  );
}

function isReview(value: unknown): value is Review {
  return (
    isObject(value) &&
    typeof value.id === "string" &&
    typeof value.bookingId === "string" &&
    typeof value.eventId === "string" &&
    typeof value.eventTitle === "string" &&
    typeof value.reviewerId === "string" &&
    typeof value.reviewerName === "string" &&
    typeof value.revieweeId === "string" &&
    isReviewRatings(value.ratings) &&
    typeof value.feedback === "string" &&
    value.feedback.trim().length > 0 &&
    isTimestamp(value.createdAt)
  );
}

function readReviews(storage: ReviewStorage): Review[] {
  const stored = storage.getItem(STORAGE_KEY);

  if (stored === null) {
    return [];
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(stored);
  } catch (error) {
    throw new Error(
      "Stored reviews are invalid.",
      { cause: error },
    );
  }

  if (
    !Array.isArray(parsed) ||
    !parsed.every(isReview)
  ) {
    throw new Error("Stored reviews are invalid.");
  }

  return parsed;
}

function getAllowedReviewees(
  booking: {
    venueId?: string;
    promoterId: string;
    bandId: string;
  },
  reviewer: LocalAccount,
): string[] {
  if (
    reviewer.accountType === "band" &&
    reviewer.id === booking.bandId
  ) {
    return [
      booking.promoterId,
      ...(booking.venueId ? [booking.venueId] : []),
    ];
  }

  if (
    reviewer.accountType === "promoter" &&
    reviewer.id === booking.promoterId
  ) {
    return [
      booking.bandId,
      ...(booking.venueId ? [booking.venueId] : []),
    ];
  }

  if (
    reviewer.accountType === "venue" &&
    reviewer.id === booking.venueId
  ) {
    return [booking.bandId, booking.promoterId];
  }

  return [];
}

function createReviewStore(
  storage: ReviewStorage,
): ReviewStore {
  const applicationStore = createApplicationStore(storage);
  const eventStore = createEventStore(storage);
  const venueBookingStore = createVenueBookingStore(storage);

  function getAll(): Review[] {
    return readReviews(storage);
  }

  function getForProfile(profileId: string): Review[] {
    return getAll().filter(
      (review) => review.revieweeId === profileId,
    );
  }

  function getReputationFor(profileId: string): Reputation {
    const reviews = getForProfile(profileId);

    if (reviews.length === 0) {
      return { average: 0, reviewCount: 0 };
    }

    const ratingTotal = reviews.reduce(
      (total, review) =>
        total + ratingFields.reduce(
          (sum, field) => sum + review.ratings[field],
          0,
        ),
      0,
    );
    const average = ratingTotal /
      (reviews.length * ratingFields.length);

    return {
      average: Math.round(average * 10) / 10,
      reviewCount: reviews.length,
    };
  }

  function submit({
    bookingId,
    reviewer,
    revieweeId,
    ratings,
    feedback,
  }: ReviewSubmission): Review {
    const booking = applicationStore
      .getConfirmedBookings()
      .find((item) => item.id === bookingId);

    if (!booking) {
      throw new Error(
        "A confirmed booking is required to review.",
      );
    }

    const event = eventStore.getById(booking.eventId);

    if (!event) {
      throw new Error(
        "A confirmed booking event is required to review.",
      );
    }

    if (event.status !== "completed") {
      throw new Error(
        "Reviews require a completed event.",
      );
    }

    if (Date.parse(event.startsAt) > Date.now()) {
      throw new Error(
        "Reviews require a completed past event.",
      );
    }

    const confirmedVenueBooking =
      venueBookingStore.getConfirmedForEvent(event.id);
    if (
      confirmedVenueBooking &&
      event.venueId !== confirmedVenueBooking.venueId
    ) {
      throw new Error(
        "This booking does not match the event.",
      );
    }

    const bookingForReview: typeof booking = {
      ...booking,
      ...(confirmedVenueBooking
        ? { venueId: confirmedVenueBooking.venueId }
        : {}),
    };
    if (!confirmedVenueBooking) {
      delete bookingForReview.venueId;
    }

    const eventSlot = event.slots.find(
      (slot) => slot.id === booking.slotId,
    );
    if (
      booking.status !== "confirmed" ||
      booking.eventId !== event.id ||
      booking.eventTitle !== event.title ||
      booking.promoterId !== event.promoterId ||
      booking.startsAt !== event.startsAt ||
      !eventSlot ||
      eventSlot.title !== booking.slotTitle
    ) {
      throw new Error(
        "This booking does not match the event.",
      );
    }

    const allowedReviewees = getAllowedReviewees(
      bookingForReview,
      reviewer,
    );
    if (allowedReviewees.length === 0) {
      throw new Error(
        "Only confirmed event participants can review.",
      );
    }

    if (!allowedReviewees.includes(revieweeId)) {
      throw new Error(
        "Reviews must be between event participants.",
      );
    }

    if (!isReviewRatings(ratings)) {
      throw new Error(
        "Ratings must be whole numbers from 1 to 5.",
      );
    }

    const trimmedFeedback = feedback.trim();
    if (!trimmedFeedback) {
      throw new Error("Add written feedback.");
    }

    const reviews = getAll();
    if (
      reviews.some(
        (review) =>
          review.bookingId === booking.id &&
          review.reviewerId === reviewer.id &&
          review.revieweeId === revieweeId,
      )
    ) {
      throw new Error(
        "You have already reviewed this participant.",
      );
    }

    const review: Review = {
      id: globalThis.crypto.randomUUID(),
      bookingId: booking.id,
      eventId: event.id,
      eventTitle: event.title,
      reviewerId: reviewer.id,
      reviewerName: reviewer.username,
      revieweeId,
      ratings,
      feedback: trimmedFeedback,
      createdAt: new Date().toISOString(),
    };
    storage.setItem(
      STORAGE_KEY,
      JSON.stringify([...reviews, review]),
    );

    return review;
  }

  return {
    getAll,
    getForProfile,
    getReputationFor,
    submit,
  };
}

export { createReviewStore };
