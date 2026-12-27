import { Button, colors, themeStyles } from "./theme";
import { useIsFocused } from "@react-navigation/native";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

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

function VenueBookingsScreen({ account, backend, refreshVersion = 0, onMarketplaceChanged, onMutationError, active = true }: {
  account: LocalAccount | undefined;
  backend: Backend;
  refreshVersion?: number;
  onMarketplaceChanged: () => void;
  onMutationError: (message: string) => void;
  active?: boolean;
}) {
  const screenFocused = useIsFocused();
  const focused = screenFocused && active;
  const role = account?.accountType === "venue" || account?.accountType === "promoter"
    ? account.accountType : undefined;
  const accountId = role ? account?.id : undefined;
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [messageIsError, setMessageIsError] = useState(false);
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
    setMessageIsError(false);
    const isCurrent = () => mounted.current && identity.current.accountId === accountId &&
      identity.current.role === role && identity.current.backend === backend;
    try {
      await operation();
      if (isCurrent()) setMessage(success);
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : "Could not update venue bookings.";
      const explanation = `${reason} The change may have succeeded; refresh venue bookings before retrying.`;
      if (isCurrent()) {
        setMessageIsError(true);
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

  if (!account) return <ActivityIndicator color={colors.primary} accessibilityLabel="Loading account" />;
  if (!role || !accountId) return <Text style={themeStyles.text}>Only venues and promoters can manage venue bookings.</Text>;
  const current = state.accountId === accountId && state.role === role && state.backend === backend;
  const data = current && state.status === "loaded" ? state.data : undefined;
  const availability = data?.availability;
  const ownEvents = data?.events.filter((event) => event.promoterId === accountId && event.status === "open") ?? [];

  return <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content} refreshControl={
    <RefreshControl colors={[colors.primary]} progressBackgroundColor={colors.secondaryBackground} enabled={focused} refreshing={refreshing} onRefresh={() => {
      setRefreshing(true);
      setAttempt((value) => value + 1);
    }} />
  }>
    <Text style={[themeStyles.text, styles.title]}>{role === "venue" ? "Venue availability and requests" : "Find and book venues"}</Text>
    {!!message && <Text style={messageIsError ? themeStyles.error : themeStyles.success}
      accessibilityLiveRegion="polite">{message}</Text>}
    {busy && <ActivityIndicator color={colors.primary} accessibilityLabel="Updating venue bookings" />}
    {(!current || state.status === "loading") && <ActivityIndicator color={colors.primary} accessibilityLabel="Loading venue bookings" />}
    {current && state.status === "error" && <>
      <Text style={themeStyles.error} accessibilityLiveRegion="polite">{state.message}</Text>
      <Button color={colors.card} title="Retry venue bookings" onPress={() => setAttempt((value) => value + 1)} />
    </>}
    {data && role === "venue" && availability && <>
      <Text style={[themeStyles.text, styles.heading]}>Availability</Text>
      <Text style={themeStyles.text}>{availability.calendarEnabled ? "Calendar enabled" : "Open to requests on any date"}</Text>
      <Button color={colors.primary} title={availability.calendarEnabled ? "Allow requests on any date" : "Use availability calendar"}
        disabled={busy} onPress={() => void change(
          () => backend.marketplace.saveVenueAvailability(accountId, !availability.calendarEnabled, availability.availableDates),
          "Availability updated.",
        )} />
      {availability.calendarEnabled && <>
        <Text style={themeStyles.text}>Available dates (YYYY-MM-DD)</Text>
        <TextInput underlineColorAndroid="transparent" placeholderTextColor={colors.secondaryText} selectionColor={colors.primary} accessibilityLabel="Available date" style={[themeStyles.input, styles.input]} value={date} onChangeText={setDate} />
        <Button color={colors.primary} title="Add available date" disabled={busy} onPress={() => {
          const value = date.trim();
          if (availability.availableDates.includes(value)) {
            setMessageIsError(true);
            setMessage("This date is already listed.");
            return;
          }
          void change(() => backend.marketplace.saveVenueAvailability(accountId, true,
            [...availability.availableDates, value]), "Availability updated.");
        }} />
        {availability.availableDates.length === 0 && <Text style={themeStyles.secondaryText}>No dates available.</Text>}
        {availability.availableDates.map((item) => <View key={item} style={styles.section}>
          <Text style={themeStyles.text}>{item}</Text>
          <Button color={colors.card} title={`Remove ${item}`} disabled={busy} onPress={() => void change(
            () => backend.marketplace.saveVenueAvailability(accountId, true,
              availability.availableDates.filter((value) => value !== item)), "Availability updated.",
          )} />
        </View>)}
      </>}
    </>}
    {data && role === "promoter" && <>
      {ownEvents.length === 0 && <Text style={themeStyles.secondaryText}>No open events to book.</Text>}
      {data.venues.length === 0 && <Text style={themeStyles.secondaryText}>No venue profiles available.</Text>}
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
          <Text style={[themeStyles.text, styles.heading]}>{event.title}</Text>
          <Text style={themeStyles.text}>{formatLondonEventTime(event.startsAt)} - {event.location}</Text>
          {active ? <Text style={themeStyles.text}>This event already has an active venue request.</Text> :
            venues.length === 0 ? <Text style={themeStyles.secondaryText}>No venues available for this date.</Text> : venues.map((venue) => {
              const availability = data.venueAvailabilities.find((item) => item.venueId === venue.id);
              return <View key={venue.id} style={styles.section}>
                <Text style={[themeStyles.text, styles.heading]}>{venue.name}</Text>
                {!!venue.location && <Text style={themeStyles.text}>Location: {venue.location}</Text>}
                {!!venue.address && <Text style={themeStyles.text}>Address: {venue.address}</Text>}
                <Text style={themeStyles.text}>Capacity: {venue.capacity}</Text>
                {!!venue.description && <Text style={themeStyles.text}>{venue.description}</Text>}
                {venue.facilities.length > 0 && <Text style={themeStyles.text}>Facilities: {venue.facilities.join(", ")}</Text>}
                <Text style={themeStyles.text}>{availability?.calendarEnabled ? "Available on this date" : "Open to requests on any date"}</Text>
                <Button color={colors.primary} title={`Request ${venue.name} for ${event.title}`} disabled={busy}
                  onPress={() => void change(() => backend.marketplace.requestVenue(
                    crypto.randomUUID(), event.id, venue.id), "Venue request sent.")} />
              </View>;
            })}
        </View>;
      })}
    </>}
    {data && <>
      <Text style={[themeStyles.text, styles.heading]}>Venue booking requests</Text>
      {data.requests.length === 0 ? <Text style={themeStyles.secondaryText}>No venue booking requests yet.</Text> : data.requests.map((request) => {
        const event = data.events.find((item) => item.id === request.eventId && item.promoterId === request.promoterId);
        const venue = data.venues.find((item) => item.id === request.venueId);
        return <View key={request.id} style={styles.card}>
          <Text style={[themeStyles.text, styles.heading]}>{request.eventTitle}</Text>
          <Text style={themeStyles.text}>Promoter: {request.promoterName}</Text>
          {venue && <Text style={themeStyles.text}>Venue: {venue.name}</Text>}
          {event && <Text style={themeStyles.text}>{formatLondonEventTime(event.startsAt)} - {event.location}</Text>}
          {!event && role === "venue" && <Text style={themeStyles.text}>Event date and location unavailable. Check with the promoter before responding.</Text>}
          <Text style={themeStyles.text}>Request status: {request.status}</Text>
          <Text style={themeStyles.text}>Requested: {formatLondonEventTime(request.requestedAt)}</Text>
          {request.respondedAt && <Text style={themeStyles.text}>Responded: {formatLondonEventTime(request.respondedAt)}</Text>}
          {role === "venue" && request.venueId === accountId && request.status === "pending" && <>
            <Button color={colors.primary} title={`Accept request for ${request.eventTitle}`} disabled={busy}
              onPress={() => void change(() => backend.marketplace.respondToVenue(request.id, "accept"), "Venue request accepted.")} />
            <Button color={colors.card} title={`Reject request for ${request.eventTitle}`} disabled={busy}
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
  card: { padding: 16, gap: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, borderRadius: 8 },
  section: { gap: 8 },
  input: { borderWidth: 1, borderColor: colors.secondaryText, borderRadius: 4, padding: 10 },
});

export { VenueBookingsScreen };
