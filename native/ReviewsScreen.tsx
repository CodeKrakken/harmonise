import { Button, colors, themeStyles } from "./theme";
import { useIsFocused } from "@react-navigation/native";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import type { SharedReview } from "../backend/hasura/reviewStore";
import type { ConfirmedBooking, LiveEvent, LocalAccount, Reputation, ReviewRatings } from "../shared.types";
import { formatLondonEventTime } from "../shared.functions";
import type { createNativeBackend } from "./backend";

type NativeBackend = ReturnType<typeof createNativeBackend>;
type ReviewsBackend = Pick<NativeBackend, "reviews"> & {
  marketplace: Pick<NativeBackend["marketplace"], "getEvents" | "getConfirmedBookings">;
};
type Identity = { accountId?: string; accountType?: LocalAccount["accountType"]; backend: ReviewsBackend };
type Loaded = {
  status: "loaded";
  identity: Identity;
  events: LiveEvent[];
  bookings: ConfirmedBooking[];
  received: SharedReview[];
  submitted: SharedReview[];
  reputation: Reputation;
};
type State = { status: "loading"; identity: Identity } | {
  status: "error"; identity: Identity; message: string;
} | Loaded;
type Target = {
  key: string;
  event: LiveEvent;
  revieweeId: string;
  name: string;
  booking?: ConfirmedBooking;
};
type FormValues = { ratings: Partial<ReviewRatings>; feedback: string };
type RatingKey = keyof ReviewRatings;
const ratingFields: { key: RatingKey; label: string }[] = [
  { key: "reliability", label: "Reliability" },
  { key: "communication", label: "Communication" },
  { key: "professionalism", label: "Professionalism" },
  { key: "paymentReliability", label: "Payment reliability" },
  { key: "organisation", label: "Organisation" },
  { key: "fairness", label: "Fairness" },
];

function failureMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function ReviewsScreen({ account, backend, refreshVersion = 0 }: {
  account?: LocalAccount; backend: ReviewsBackend; refreshVersion?: number;
}) {
  const focused = useIsFocused();
  const accountId = account?.id;
  const accountType = account?.accountType;
  const [state, setState] = useState<State>({ status: "loading", identity: { backend } });
  const [attempt, setAttempt] = useState(0);
  const [forms, setForms] = useState<Record<string, FormValues>>({});
  const [notice, setNotice] = useState<{ text: string; error: boolean }>();
  const [busy, setBusy] = useState(false);
  const operation = useRef<Identity | null>(null);
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  const identity = useRef<Identity>({ accountId, accountType, backend });
  if (identity.current.accountId !== accountId || identity.current.accountType !== accountType ||
      identity.current.backend !== backend) {
    identity.current = { accountId, accountType, backend };
  }

  useEffect(() => {
    setForms({});
    setNotice(undefined);
    setBusy(false);
    operation.current = null;
  }, [accountId, accountType, backend]);

  useEffect(() => {
    if (!focused || !accountId || !accountType) return;
    let active = true;
    const requestIdentity = identity.current;
    setState({ status: "loading", identity: requestIdentity });
    void Promise.all([
      backend.marketplace.getEvents(),
      backend.marketplace.getConfirmedBookings(),
      backend.reviews.getByReviewer(accountId),
      backend.reviews.getForProfile(accountId),
      backend.reviews.getReputationFor(accountId),
    ]).then(([events, bookings, submitted, received, reputation]) => {
      if (active) setState({
        status: "loaded", identity: requestIdentity, events, bookings, submitted, received, reputation,
      });
    }).catch((error: unknown) => {
      if (active) setState({
        status: "error", identity: requestIdentity,
        message: failureMessage(error, "Could not load reviews."),
      });
    });
    return () => { active = false; };
  }, [focused, accountId, accountType, backend, attempt, refreshVersion]);

  function isCurrent(requestIdentity: Identity): boolean {
    return identity.current === requestIdentity && focusedRef.current;
  }

  function setRating(key: string, field: RatingKey, rating: number): void {
    setForms((current) => ({
      ...current,
      [key]: {
        ratings: { ...current[key]?.ratings, [field]: rating },
        feedback: current[key]?.feedback ?? "",
      },
    }));
  }

  function setFeedback(key: string, feedback: string): void {
    setForms((current) => ({
      ...current,
      [key]: { ratings: current[key]?.ratings ?? {}, feedback },
    }));
  }

  async function submit(target: Target): Promise<void> {
    if (operation.current && operation.current === identity.current) return;
    const values = forms[target.key];
    if (!values || ratingFields.some(({ key }) => !Number.isInteger(values.ratings[key]) ||
        (values.ratings[key] ?? 0) < 1 || (values.ratings[key] ?? 0) > 5)) {
      setNotice({ text: "Choose a rating for each category from 1 to 5.", error: true });
      return;
    }
    const feedback = values.feedback.trim();
    if (!feedback || feedback.length > 1000) {
      setNotice({ text: "Write feedback before submitting (maximum 1000 characters).", error: true });
      return;
    }
    const currentIdentity = identity.current;
    const ratings = values.ratings as ReviewRatings;
    operation.current = currentIdentity;
    setBusy(true);
    setNotice(undefined);
    try {
      if (target.booking) {
        await backend.reviews.submit(target.booking.id, target.revieweeId, ratings, feedback);
      } else {
        await backend.reviews.submitVenueReview(target.event.id, target.revieweeId, ratings, feedback);
      }
      if (isCurrent(currentIdentity)) {
        setNotice({ text: "Review submitted.", error: false });
        setForms((current) => {
          const next = { ...current };
          delete next[target.key];
          return next;
        });
      }
    } catch (error) {
      if (isCurrent(currentIdentity)) setNotice({
        text: `${failureMessage(error, "Review request failed.")} The review may have succeeded; ` +
          "refresh submitted reviews before retrying.",
        error: true,
      });
    } finally {
      if (operation.current === currentIdentity) operation.current = null;
      if (isCurrent(currentIdentity)) {
        setBusy(false);
        setAttempt((value) => value + 1);
      }
    }
  }

  const current = account && state.identity.accountId === accountId &&
    state.identity.accountType === accountType && state.identity.backend === backend;
  if (!account) return <Text style={themeStyles.text}>Sign in to view reviews.</Text>;
  if (!focused || !current || state.status === "loading") {
    return <ActivityIndicator color={colors.primary} accessibilityLabel="Loading reviews" />;
  }
  if (state.status === "error") return <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content}>
    <Text style={[themeStyles.text, styles.title]}>Reviews</Text>
    <Text style={themeStyles.error} accessibilityLiveRegion="polite">{state.message}</Text>
    <Button color={colors.card} title="Retry reviews" onPress={() => setAttempt((value) => value + 1)} />
  </ScrollView>;

  const received = state.received.filter((review) => review.revieweeId === accountId);
  const submitted = state.submitted.filter((review) => review.reviewerId === accountId);
  const targets: Target[] = [];
  const missingEvents = new Set<string>();
  const inconsistentEvents = new Set<string>();
  const bookings = state.bookings.filter((booking) => accountType === "band" ? booking.bandId === accountId :
    accountType === "promoter" ? booking.promoterId === accountId : booking.venueId === accountId);
  for (const booking of bookings) {
    const event = state.events.find((item) => item.id === booking.eventId);
    if (!event) {
      missingEvents.add(booking.eventTitle);
      continue;
    }
    if (event.promoterId !== booking.promoterId || event.venueId !== booking.venueId) {
      inconsistentEvents.add(booking.eventTitle);
      continue;
    }
    if (event.status !== "completed" || Date.parse(event.startsAt) > Date.now()) continue;
    const revieweeIds = accountType === "band"
      ? [booking.promoterId, booking.venueId]
      : [booking.bandId];
    for (const revieweeId of revieweeIds) {
      if (!revieweeId || revieweeId === accountId ||
          state.submitted.some((review) => review.bookingId === booking.id && review.revieweeId === revieweeId)) {
        continue;
      }
      targets.push({
        key: `${booking.id}:${revieweeId}`,
        event,
        revieweeId,
        name: revieweeId === booking.bandId ? booking.bandName : revieweeId,
        booking,
      });
    }
  }
  if (accountType !== "band") {
    for (const event of state.events) {
      if (event.status !== "completed" || Date.parse(event.startsAt) > Date.now() || !event.venueId) continue;
      const revieweeId = accountType === "promoter" && event.promoterId === accountId ? event.venueId :
        accountType === "venue" && event.venueId === accountId ? event.promoterId : undefined;
      if (!revieweeId || revieweeId === accountId ||
          state.submitted.some((review) => review.eventId === event.id && review.revieweeId === revieweeId)) continue;
      const key = `event:${event.id}:${revieweeId}`;
      if (!targets.some((target) => target.key === key)) {
        targets.push({ key, event, revieweeId, name: revieweeId });
      }
    }
  }

  return <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content}>
    <Text style={[themeStyles.text, styles.title]}>Reviews</Text>
    <Button color={colors.card} title="Refresh reviews" disabled={busy} onPress={() => setAttempt((value) => value + 1)} />
    {notice && <Text style={notice.error ? themeStyles.error : themeStyles.success} accessibilityLiveRegion="polite">{notice.text}</Text>}
    <View style={styles.section} accessibilityLabel="Reputation">
      <Text style={[themeStyles.text, styles.heading]}>Reputation</Text>
      <Text style={themeStyles.text}>{state.reputation.reviewCount > 0
        ? `${state.reputation.average.toFixed(1)} from ${state.reputation.reviewCount} ` +
          `${state.reputation.reviewCount === 1 ? "review" : "reviews"}`
        : "Not yet reviewed"}</Text>
    </View>
    <View style={styles.section} accessibilityLabel="Review history">
      <Text style={[themeStyles.text, styles.heading]}>Review history</Text>
      {received.length === 0 ? <Text style={themeStyles.secondaryText}>No reviews yet.</Text> : received.map((review) => (
        <View style={styles.card} key={review.id}>
          <Text style={themeStyles.text}>{state.events.find((event) => event.id === review.eventId)?.title ?? "Completed event"}</Text>
          <Text style={themeStyles.text}>Reviewed by {review.reviewerId}</Text>
          <Text style={themeStyles.text}>{formatLondonEventTime(review.createdAt)}</Text>
          {ratingFields.map(({ key, label }) =>
            <Text style={themeStyles.text} key={key}>{label}: {review.ratings[key]}/5</Text>)}
          <Text style={themeStyles.text}>{review.feedback}</Text>
        </View>
      ))}
    </View>
    <View style={styles.section} accessibilityLabel="Submitted reviews">
      <Text style={[themeStyles.text, styles.heading]}>Your submitted reviews</Text>
      {submitted.length === 0 ? <Text style={themeStyles.secondaryText}>No submitted reviews yet.</Text> : submitted.map((review) => (
        <View style={styles.card} key={review.id}>
          <Text style={themeStyles.text}>Review for {review.revieweeId}</Text>
          <Text style={themeStyles.text}>{formatLondonEventTime(review.createdAt)}</Text>
          <Text style={themeStyles.text}>{review.feedback}</Text>
        </View>
      ))}
    </View>
    <View style={styles.section} accessibilityLabel="Reviews to submit">
      <Text style={[themeStyles.text, styles.heading]}>Reviews to submit</Text>
      {missingEvents.size > 0 && [...missingEvents].map((title) =>
        <Text style={themeStyles.error} key={title} accessibilityLiveRegion="polite">
          {title}: Event details unavailable; review eligibility cannot be shown.
        </Text>)}
      {inconsistentEvents.size > 0 && [...inconsistentEvents].map((title) =>
        <Text style={themeStyles.error} key={title} accessibilityLiveRegion="polite">
          {title}: Event details inconsistent; refresh before reviewing.
        </Text>)}
      {targets.length === 0 && missingEvents.size === 0 && inconsistentEvents.size === 0 &&
        <Text style={themeStyles.secondaryText}>No eligible reviews to submit.</Text>}
      {targets.map((target) => <View style={styles.card} key={target.key}>
        <Text style={[themeStyles.text, styles.heading]}>{`Review ${target.name} for ${target.event.title}`}</Text>
        <Text style={themeStyles.text}>{formatLondonEventTime(target.event.startsAt)}</Text>
        {ratingFields.map(({ key, label }) => <View key={key} style={styles.rating}>
          <Text style={themeStyles.text}>{label}</Text>
          <View style={styles.ratingOptions}>
            {[1, 2, 3, 4, 5].map((rating) => {
              const selected = forms[target.key]?.ratings[key] === rating;
              return <Button color={colors.card} key={rating}
                title={`${label} rating ${rating}${selected ? " selected" : ""} for ${target.name}`}
                accessibilityLabel={`${label} ${rating} for ${target.name}`}
                accessibilityState={{ selected }}
                disabled={busy}
                onPress={() => setRating(target.key, key, rating)} />;
            })}
          </View>
        </View>)}
        <TextInput underlineColorAndroid="transparent" placeholderTextColor={colors.secondaryText} selectionColor={colors.primary} style={themeStyles.input} accessibilityLabel={`Written feedback for ${target.name}`} value={forms[target.key]?.feedback ?? ""}
          onChangeText={(value) => setFeedback(target.key, value)} maxLength={1000}
          placeholder="Written feedback" editable={!busy} multiline />
        <Button color={colors.primary} title={`Submit review for ${target.name}`} disabled={busy}
          onPress={() => { void submit(target); }} />
      </View>)}
    </View>
    {notice?.error && <Button color={colors.card} title="Retry reviews" disabled={busy}
      onPress={() => setAttempt((value) => value + 1)} />}
  </ScrollView>;
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, padding: 24, gap: 16 },
  section: { gap: 8 },
  title: { fontSize: 24, fontWeight: "bold" },
  heading: { fontSize: 18, fontWeight: "bold" },
  card: { padding: 16, gap: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, borderRadius: 8 },
  rating: { gap: 4 },
  ratingOptions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between" },
});

export { ReviewsScreen };
