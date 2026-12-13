import { useIsFocused } from "@react-navigation/native";
import { useEffect, useState } from "react";
import { ActivityIndicator, Button, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";

import { formatFinancialTerms, formatLondonEventTime } from "../shared.functions";
import type { ConfirmedBooking, LiveEvent, LocalAccount, Profile, VenueBookingRequest } from "../shared.types";
import type { createNativeBackend } from "./backend";

type Backend = Pick<ReturnType<typeof createNativeBackend>, "getProfileById"> & {
  marketplace: Pick<ReturnType<typeof createNativeBackend>["marketplace"],
    "getBookingHistory" | "getEvents" | "getVenueRequests">;
};
type State = { accountId?: string; role?: LocalAccount["accountType"]; backend?: Backend } & (
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "loaded"; bookings: ConfirmedBooking[]; events: LiveEvent[];
      requests: VenueBookingRequest[]; profiles: Profile[] }
);

function BookingHistoryScreen({ account, backend, refreshVersion = 0 }: {
  account: LocalAccount | undefined; backend: Backend; refreshVersion?: number;
}) {
  const focused = useIsFocused();
  const accountId = account?.id;
  const role = account?.accountType;
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (!focused || !accountId || !role) return;
    let active = true;
    setState({ status: "loading", accountId, role, backend });
    void (async () => {
      try {
        const [received, receivedRequests] = await Promise.all([
          backend.marketplace.getBookingHistory(),
          role === "band" ? Promise.resolve([]) : backend.marketplace.getVenueRequests(),
        ]);
        const bookings = received.filter((item) => role === "band" ? item.bandId === accountId
          : role === "promoter" ? item.promoterId === accountId : item.venueId === accountId);
        const requests = receivedRequests.filter((item) => role === "venue"
          ? item.venueId === accountId : role === "promoter" && item.promoterId === accountId);
        const ids = [...new Set([
          ...bookings.flatMap((item) => role === "band" ? [item.promoterId]
            : role === "promoter" ? [item.bandId] : [item.bandId, item.promoterId]),
          ...(role === "promoter" ? requests.map((item) => item.venueId) : []),
        ])];
        const [events, profiles] = bookings.length || requests.length
          ? await Promise.all([backend.marketplace.getEvents(),
            Promise.all(ids.map((id) => backend.getProfileById(id)))])
          : [[], []];
        if (active) setState({ status: "loaded", accountId, role, backend, bookings, requests, events,
          profiles: profiles.filter((profile): profile is Profile => profile !== undefined) });
      } catch (cause) {
        if (active) setState({ status: "error", accountId, role, backend,
          message: cause instanceof Error ? cause.message : "Could not load booking history." });
      } finally {
        if (active) setRefreshing(false);
      }
    })();
    return () => { active = false; };
  }, [focused, accountId, role, backend, attempt, refreshVersion]);

  if (!account || !accountId || !role) return <ActivityIndicator accessibilityLabel="Loading account" />;
  const current = state.accountId === accountId && state.role === role && state.backend === backend;
  return <ScrollView contentContainerStyle={styles.content} refreshControl={
    <RefreshControl enabled={focused} refreshing={refreshing} onRefresh={() => {
      setRefreshing(true);
      setAttempt((value) => value + 1);
    }} />
  }>
    <Text style={styles.title}>Booking history</Text>
    {(!current || state.status === "loading") && <ActivityIndicator accessibilityLabel="Loading booking history" />}
    {current && state.status === "error" && <>
      <Text accessibilityLiveRegion="polite">{state.message}</Text>
      <Button title="Retry booking history" onPress={() => setAttempt((value) => value + 1)} />
    </>}
    {current && state.status === "loaded" && <>
      {state.bookings.length === 0 && state.requests.length === 0 && <Text>No booking history.</Text>}
      {state.bookings.map((booking) => {
        const event = state.events.find((item) => item.id === booking.eventId && item.promoterId === booking.promoterId);
        const slot = event?.slots.find((item) => item.id === booking.slotId);
        const promoter = state.profiles.find((item) => item.id === booking.promoterId && item.accountType === "promoter");
        const band = state.profiles.find((item) => item.id === booking.bandId && item.accountType === "band");
        const status = booking.status === "cancelled" ? "cancelled"
          : event?.status === "completed" ? "completed (event status)" : "confirmed";
        return <View style={styles.card} key={booking.id}>
          <Text style={styles.heading}>{booking.eventTitle}</Text>
          <Text>Booking status: {status}</Text>
          <Text>Booked event date: {formatLondonEventTime(booking.startsAt)}</Text>
          <Text>Booked slot: {booking.slotTitle}</Text>
          <Text>Band: {booking.bandName}</Text>
          {role !== "promoter" && <Text>Promoter: {promoter?.name ?? "Profile unavailable"}</Text>}
          {role !== "band" && band && <Text>Current band profile: {band.name}</Text>}
          <Text>Agreed terms: {formatFinancialTerms(booking.financialTerms)}</Text>
          {event ? <>
            <Text>Current event date and location: {formatLondonEventTime(event.startsAt)} - {event.location}</Text>
            {slot && <Text>Current slot: {slot.startTime} - {slot.durationMinutes} minutes</Text>}
            {booking.status === "cancelled" && event.cancelledAt &&
              <Text>Event cancelled: {formatLondonEventTime(event.cancelledAt)}</Text>}
          </> : <Text>Current event details unavailable; completion status cannot be determined.</Text>}
          {booking.status === "cancelled" && <Text>Cancellation reason and booking cancellation time are not available.</Text>}
        </View>;
      })}
      {role !== "band" && state.requests.length > 0 && <Text style={styles.heading}>Venue requests</Text>}
      {state.requests.map((request) => {
        const event = state.events.find((item) => item.id === request.eventId && item.promoterId === request.promoterId);
        const venue = state.profiles.find((item) => item.id === request.venueId && item.accountType === "venue");
        return <View style={styles.card} key={request.id}>
          <Text style={styles.heading}>{request.eventTitle}</Text>
          <Text>Promoter: {request.promoterName}</Text>
          {role === "promoter" && <Text>Venue: {venue?.name ?? "Profile unavailable"}</Text>}
          <Text>Venue request status: {request.status}</Text>
          {request.statusBeforeCancellation && <Text>Status before cancellation: {request.statusBeforeCancellation}</Text>}
          <Text>Requested: {formatLondonEventTime(request.requestedAt)}</Text>
          {request.respondedAt && <Text>Responded: {formatLondonEventTime(request.respondedAt)}</Text>}
          {event ? <Text>Current event date and location: {formatLondonEventTime(event.startsAt)} - {event.location}</Text>
            : <Text>Current event details unavailable.</Text>}
          {request.status === "cancelled" && event?.cancelledAt &&
            <Text>Event cancelled: {formatLondonEventTime(event.cancelledAt)}</Text>}
          {request.status === "cancelled" && <Text>Cancellation reason and request cancellation time are not available.</Text>}
        </View>;
      })}
    </>}
  </ScrollView>;
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, padding: 24, gap: 12 },
  title: { fontSize: 24, fontWeight: "bold" },
  heading: { fontSize: 18, fontWeight: "bold" },
  card: { padding: 16, gap: 8, borderWidth: 1, borderColor: "#cccccc", borderRadius: 8 },
});

export { BookingHistoryScreen };
