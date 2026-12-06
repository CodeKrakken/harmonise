import { useEffect, useRef, useState } from "react";
import { createEventBookingStore } from "../../../backend/hasura/eventBookingStore";
import type { HasuraClient } from "../../../backend/hasura/hasuraClient";
import { createSharedReviewStore } from "../../../backend/hasura/reviewStore";
import type { SharedReview } from "../../../backend/hasura/reviewStore";
import type { ConfirmedBooking, LiveEvent, LocalAccount, Profile, ReviewRatings } from "../../../shared.types";
import { reviewFields } from "../reviewFields";

type Props = {
  account: LocalAccount;
  client: HasuraClient;
  events: LiveEvent[];
  profiles: Profile[];
};

type Loaded = {
  status: "loaded";
  accountId: string;
  accountType: LocalAccount["accountType"];
  client: HasuraClient;
  bookings: ConfirmedBooking[];
  reviews: SharedReview[];
};
type State = { status: "loading" } | Loaded | {
  status: "error";
  accountId: string;
  accountType: LocalAccount["accountType"];
  client: HasuraClient;
  message: string;
};
type ReviewTarget = { booking?: ConfirmedBooking; event: LiveEvent; id: string; name: string };

function SharedReviews({ account, client, events, profiles }: Props) {
  const { id: accountId, accountType } = account;
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
  const identity = useRef({ accountId, accountType, client });
  const mounted = useRef(true);
  if (identity.current.accountId !== accountId ||
    identity.current.accountType !== accountType || identity.current.client !== client) {
    identity.current = { accountId, accountType, client };
  }

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    setPending(false);
    setMessage(undefined);
  }, [accountId, accountType, client]);

  useEffect(() => {
    let active = true;
    setState({ status: "loading" });
    void Promise.all([
      createEventBookingStore(client).getConfirmedBookings(),
      createSharedReviewStore(client).getByReviewer(accountId),
    ]).then(([bookings, reviews]) => {
      if (active) {
        setState({ status: "loaded", accountId, accountType, client, bookings, reviews });
        setPending(false);
      }
    }).catch((cause: unknown) => {
      if (active) {
        setState({
          status: "error", accountId, accountType, client,
          message: cause instanceof Error ? cause.message : "Could not load reviews.",
        });
        setPending(false);
      }
    });
    return () => { active = false; };
  }, [accountId, accountType, client, attempt]);

  async function submit(target: ReviewTarget, form: HTMLFormElement) {
    const data = new FormData(form);
    const ratings: ReviewRatings = {
      reliability: Number(data.get("reliability")),
      communication: Number(data.get("communication")),
      professionalism: Number(data.get("professionalism")),
      paymentReliability: Number(data.get("paymentReliability")),
      organisation: Number(data.get("organisation")),
      fairness: Number(data.get("fairness")),
    };
    const submissionIdentity = identity.current;
    const sameIdentity = () => mounted.current && identity.current === submissionIdentity;
    setPending(true);
    setMessage(undefined);
    try {
      const store = createSharedReviewStore(client);
      const feedback = String(data.get("feedback") ?? "");
      if (target.booking) {
        await store.submit(target.booking.id, target.id, ratings, feedback);
      } else {
        await store.submitVenueReview(target.event.id, target.id, ratings, feedback);
      }
      if (sameIdentity()) setMessage({ text: "Review submitted.", error: false });
    } catch (cause: unknown) {
      if (sameIdentity()) setMessage({
        text: `${cause instanceof Error ? cause.message : "Review request failed."} ` +
          "The review may have succeeded; check submitted reviews before retrying.",
        error: true,
      });
    } finally {
      if (sameIdentity()) {
        setAttempt((previous) => previous + 1);
      }
    }
  }

  if (state.status === "loading" || state.accountId !== accountId ||
    state.accountType !== accountType || state.client !== client) {
    return <p role="status">Loading shared reviews…</p>;
  }
  if (state.status === "error") {
    return <section>{message && <p role={message.error ? "alert" : "status"}>{message.text}</p>}
      <p role="alert">{state.message}</p>
      <button type="button" onClick={() => setAttempt((previous) => previous + 1)}>Retry reviews</button>
    </section>;
  }

  const eligible = state.bookings.filter((booking) =>
    accountType === "band" ? booking.bandId === accountId :
      accountType === "promoter" ? booking.promoterId === accountId :
        booking.venueId === accountId);
  const missing = eligible.filter((booking) => !events.some((event) => event.id === booking.eventId));
  const inconsistent = eligible.filter((booking) => events.some((event) =>
    event.id === booking.eventId &&
    (event.promoterId !== booking.promoterId || event.venueId !== booking.venueId)));
  const targets: ReviewTarget[] = eligible.flatMap((booking) => {
    const event = events.find((item) => item.id === booking.eventId);
    if (!event || event.status !== "completed" || Date.parse(event.startsAt) > Date.now() ||
      event.promoterId !== booking.promoterId || event.venueId !== booking.venueId) return [];
    const ids = accountType === "band" ? [booking.promoterId, booking.venueId] : [booking.bandId];
    return ids.filter((id): id is string => Boolean(id) &&
      !state.reviews.some((review) => review.bookingId === booking.id && review.revieweeId === id))
      .map((id) => ({
        booking, event, id,
        name: profiles.find((profile) => profile.id === id)?.name ??
          (id === booking.bandId ? booking.bandName : id),
      }));
  });
  if (accountType !== "band") {
    for (const event of events) {
      if (event.status !== "completed" || Date.parse(event.startsAt) > Date.now() || !event.venueId) continue;
      const id = accountType === "promoter" && event.promoterId === accountId ? event.venueId :
        accountType === "venue" && event.venueId === accountId ? event.promoterId : undefined;
      if (!id || state.reviews.some((review) => review.eventId === event.id && review.revieweeId === id)) continue;
      targets.push({ event, id, name: profiles.find((profile) => profile.id === id)?.name ?? id });
    }
  }

  return <section aria-label="Reviews to submit">
    <h2>Reviews</h2>
    <p>Experimental shared reviews are not yet verified against Hasura.</p>
    {message && <p role={message.error ? "alert" : "status"}>{message.text}</p>}
    {missing.map((booking) => <p role="alert" key={booking.id}>
      {booking.eventTitle}: Event details unavailable; review eligibility cannot be shown.
    </p>)}
    {inconsistent.map((booking) => <p role="alert" key={booking.id}>
      {booking.eventTitle}: Event details inconsistent; refresh before reviewing.
    </p>)}
    {targets.length === 0 && <p>No eligible reviews to submit.</p>}
    {targets.map((target) => <form className="review-form"
      key={`${target.booking?.id ?? target.event.id}:${target.id}`} aria-label={`Review ${target.name}`}
      onSubmit={(event) => { event.preventDefault(); void submit(target, event.currentTarget); }}>
      <h3>Review {target.name} for {target.event.title}</h3>
      {reviewFields.map(({ key, label }) => <label key={key}>{label}
        <select name={key} required defaultValue="" aria-label={label} disabled={pending}>
          <option value="">Choose a rating</option>
          {[1, 2, 3, 4, 5].map((rating) => <option key={rating} value={rating}>{rating}</option>)}
        </select>
      </label>)}
      <label>Written feedback<textarea name="feedback" required maxLength={1000} disabled={pending} /></label>
      <button type="submit" disabled={pending}>Submit review for {target.name}</button>
    </form>)}
  </section>;
}

export { SharedReviews };
