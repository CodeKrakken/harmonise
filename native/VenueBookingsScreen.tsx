import { useIsFocused } from "@react-navigation/native";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Button, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { formatLondonEventTime, londonDate } from "../shared.functions";
import type { LiveEvent, LocalAccount, VenueAvailability, VenueBookingRequest, VenueProfile } from "../shared.types";
import type { createNativeBackend } from "./backend";

type Backend = Pick<ReturnType<typeof createNativeBackend>, "getAllProfiles"> & {
  marketplace: Pick<ReturnType<typeof createNativeBackend>["marketplace"],
    "getEvents" | "getVenueRequests" | "getVenueAvailability" | "getVenueAvailabilities" |
    "saveVenueAvailability" | "requestVenue" | "respondToVenue">;
};
type VenueRole = "venue" | "promoter";
type Data = {
  requests: VenueBookingRequest[];
  events: LiveEvent[];
  venues: VenueProfile[];
  availability?: VenueAvailability;
  venueAvailabilities: VenueAvailability[];
};
type State = { accountId?: string; role?: VenueRole; backend?: Backend } & (
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "loaded"; data: Data }
);

function VenueBookingsScreen({ account, backend, refreshVersion = 0, onMarketplaceChanged, onMutationError }: {
  account: LocalAccount | undefined;
  backend: Backend;
  refreshVersion?: number;
  onMarketplaceChanged: () => void;
  onMutationError: (message: string) => void;
}) {
  const focused = useIsFocused();
  const role = account?.accountType === "venue" || account?.accountType === "promoter"
    ? account.accountType : undefined;
  const accountId = role ? account?.id : undefined;
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const working = useRef(false);
  const reloadAfterMutation = useRef(false);
  const mounted = useRef(true);
  const identity = useRef({ accountId, role, backend, focused });
  identity.current = { accountId, role, backend, focused };

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    setDate("");
    setMessage("");
    setBusy(false);
    working.current = false;
    reloadAfterMutation.current = false;
  }, [accountId, role, backend]);

  useEffect(() => {
    if (!focused || !accountId || !role) return;
    let active = true;
    setState({ status: "loading", accountId, role, backend });
    void (async () => {
      try {
        const [requests, events, profiles, availability] = await Promise.all([
          backend.marketplace.getVenueRequests(),
          backend.marketplace.getEvents(),
          role === "promoter" ? backend.getAllProfiles() : Promise.resolve([]),
          role === "venue" ? backend.marketplace.getVenueAvailability(accountId) : Promise.resolve(undefined),
        ]);
        if (availability && availability.venueId !== accountId) throw new Error("Venue availability does not match your account.");
        const venues = profiles.filter((profile): profile is VenueProfile => profile.accountType === "venue");
        const venueAvailabilities = role === "promoter"
          ? await backend.marketplace.getVenueAvailabilities(venues.map((venue) => venue.id))
          : [];
        if (active) {
          setState({ status: "loaded", accountId, role, backend, data: {
            requests: requests.filter((request) => role === "venue"
              ? request.venueId === accountId : request.promoterId === accountId),
            events, venues, availability, venueAvailabilities,
          } });
          if (reloadAfterMutation.current) {
            reloadAfterMutation.current = false;
            working.current = false;
            setBusy(false);
          }
        }
      } catch (cause) {
        if (active) setState({
          status: "error", accountId, role, backend,
          message: cause instanceof Error ? cause.message : "Could not load venue bookings.",
        });
      } finally {
        if (active) setRefreshing(false);
      }
    })();
    return () => { active = false; };
  }, [focused, accountId, role, backend, attempt, refreshVersion]);

  async function change(operation: () => Promise<void>, success: string): Promise<void> {
    if (working.current || !focused || !accountId || !role || state.status !== "loaded" ||
      state.accountId !== accountId || state.role !== role || state.backend !== backend) return;
    working.current = true;
    setBusy(true);
    setMessage("");
    const isCurrent = () => mounted.current && identity.current.accountId === accountId &&
      identity.current.role === role && identity.current.backend === backend;
    try {
      await operation();
      if (isCurrent()) setMessage(success);
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : "Could not update venue bookings.";
      const explanation = `${reason} The change may have succeeded; refresh venue bookings before retrying.`;
      if (isCurrent()) {
        setMessage(explanation);
        if (!identity.current.focused) onMutationError(explanation);
      }
    } finally {
      if (isCurrent()) {
        reloadAfterMutation.current = true;
        setState({ status: "loading", accountId, role, backend });
        setAttempt((value) => value + 1);
        onMarketplaceChanged();
      }
    }
  }

  if (!account) return <ActivityIndicator accessibilityLabel="Loading account" />;
  if (!role || !accountId) return <Text>Only venues and promoters can manage venue bookings.</Text>;
  const current = state.accountId === accountId && state.role === role && state.backend === backend;
  const data = current && state.status === "loaded" ? state.data : undefined;
  const availability = data?.availability;
  const ownEvents = data?.events.filter((event) => event.promoterId === accountId && event.status === "open") ?? [];

  return <ScrollView contentContainerStyle={styles.content} refreshControl={
    <RefreshControl enabled={focused} refreshing={refreshing} onRefresh={() => {
      setRefreshing(true);
      setAttempt((value) => value + 1);
    }} />
  }>
    <Text style={styles.title}>{role === "venue" ? "Venue availability and requests" : "Find and book venues"}</Text>
    {!!message && <Text accessibilityLiveRegion="polite">{message}</Text>}
    {busy && <ActivityIndicator accessibilityLabel="Updating venue bookings" />}
    {(!current || state.status === "loading") && <ActivityIndicator accessibilityLabel="Loading venue bookings" />}
    {current && state.status === "error" && <>
      <Text accessibilityLiveRegion="polite">{state.message}</Text>
      <Button title="Retry venue bookings" onPress={() => setAttempt((value) => value + 1)} />
    </>}
    {data && role === "venue" && availability && <>
      <Text style={styles.heading}>Availability</Text>
      <Text>{availability.calendarEnabled ? "Calendar enabled" : "Open to requests on any date"}</Text>
      <Button title={availability.calendarEnabled ? "Allow requests on any date" : "Use availability calendar"}
        disabled={busy} onPress={() => void change(
          () => backend.marketplace.saveVenueAvailability(accountId, !availability.calendarEnabled, availability.availableDates),
          "Availability updated.",
        )} />
      {availability.calendarEnabled && <>
        <Text>Available dates (YYYY-MM-DD)</Text>
        <TextInput accessibilityLabel="Available date" style={styles.input} value={date} onChangeText={setDate} />
        <Button title="Add available date" disabled={busy} onPress={() => {
          const value = date.trim();
          if (availability.availableDates.includes(value)) {
            setMessage("This date is already listed.");
            return;
          }
          void change(() => backend.marketplace.saveVenueAvailability(accountId, true,
            [...availability.availableDates, value]), "Availability updated.");
        }} />
        {availability.availableDates.length === 0 && <Text>No dates available.</Text>}
        {availability.availableDates.map((item) => <View key={item} style={styles.section}>
          <Text>{item}</Text>
          <Button title={`Remove ${item}`} disabled={busy} onPress={() => void change(
            () => backend.marketplace.saveVenueAvailability(accountId, true,
              availability.availableDates.filter((value) => value !== item)), "Availability updated.",
          )} />
        </View>)}
      </>}
    </>}
    {data && role === "promoter" && <>
      {ownEvents.length === 0 && <Text>No open events to book.</Text>}
      {data.venues.length === 0 && <Text>No venue profiles available.</Text>}
      {ownEvents.map((event) => {
        const active = data.requests.some((request) => request.eventId === event.id &&
          (request.status === "pending" || request.status === "accepted"));
        const eventDate = londonDate(event.startsAt);
        const venues = data.venues.filter((venue) => {
          const availability = data.venueAvailabilities.find((item) => item.venueId === venue.id);
          return (!availability?.calendarEnabled || availability.availableDates.includes(eventDate)) &&
            !data.events.some((booked) => booked.venueId === venue.id && londonDate(booked.startsAt) === eventDate);
        });
        return <View style={styles.card} key={event.id}>
          <Text style={styles.heading}>{event.title}</Text>
          <Text>{formatLondonEventTime(event.startsAt)} - {event.location}</Text>
          {active ? <Text>This event already has an active venue request.</Text> :
            venues.length === 0 ? <Text>No venues available for this date.</Text> : venues.map((venue) => {
              const availability = data.venueAvailabilities.find((item) => item.venueId === venue.id);
              return <View key={venue.id} style={styles.section}>
                <Text style={styles.heading}>{venue.name}</Text>
                {!!venue.location && <Text>Location: {venue.location}</Text>}
                {!!venue.address && <Text>Address: {venue.address}</Text>}
                <Text>Capacity: {venue.capacity}</Text>
                {!!venue.description && <Text>{venue.description}</Text>}
                {venue.facilities.length > 0 && <Text>Facilities: {venue.facilities.join(", ")}</Text>}
                <Text>{availability?.calendarEnabled ? "Available on this date" : "Open to requests on any date"}</Text>
                <Button title={`Request ${venue.name} for ${event.title}`} disabled={busy}
                  onPress={() => void change(() => backend.marketplace.requestVenue(
                    crypto.randomUUID(), event.id, venue.id), "Venue request sent.")} />
              </View>;
            })}
        </View>;
      })}
    </>}
    {data && <>
      <Text style={styles.heading}>Venue booking requests</Text>
      {data.requests.length === 0 ? <Text>No venue booking requests yet.</Text> : data.requests.map((request) => {
        const event = data.events.find((item) => item.id === request.eventId && item.promoterId === request.promoterId);
        const venue = data.venues.find((item) => item.id === request.venueId);
        return <View key={request.id} style={styles.card}>
          <Text style={styles.heading}>{request.eventTitle}</Text>
          <Text>Promoter: {request.promoterName}</Text>
          {venue && <Text>Venue: {venue.name}</Text>}
          {event && <Text>{formatLondonEventTime(event.startsAt)} - {event.location}</Text>}
          {!event && role === "venue" && <Text>Event date and location unavailable. Check with the promoter before responding.</Text>}
          <Text>Request status: {request.status}</Text>
          <Text>Requested: {formatLondonEventTime(request.requestedAt)}</Text>
          {request.respondedAt && <Text>Responded: {formatLondonEventTime(request.respondedAt)}</Text>}
          {role === "venue" && request.venueId === accountId && request.status === "pending" && <>
            <Button title={`Accept request for ${request.eventTitle}`} disabled={busy}
              onPress={() => void change(() => backend.marketplace.respondToVenue(request.id, "accept"), "Venue request accepted.")} />
            <Button title={`Reject request for ${request.eventTitle}`} disabled={busy}
              onPress={() => void change(() => backend.marketplace.respondToVenue(request.id, "reject"), "Venue request rejected.")} />
          </>}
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
  section: { gap: 8 },
  input: { borderWidth: 1, borderColor: "#888888", borderRadius: 4, padding: 10 },
});

export { VenueBookingsScreen };
