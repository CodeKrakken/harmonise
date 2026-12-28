import { useIsFocused } from "@react-navigation/native";
import { useEffect, useState } from "react";
import { ActivityIndicator, BackHandler, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";

import { filterAvailableEvents, formatFinancialTerms } from "../shared.functions";
import type { ConfirmedBooking, GigApplication, LiveEvent, LocalAccount, Profile } from "../shared.types";
import { ApplicationsScreen } from "./ApplicationsScreen";
import type { createNativeBackend } from "./backend";
import { formatDateTime } from "./formatDateTime";
import { formatSlotFee } from "./formatSlotFee";
import { formatSlotTime } from "./formatSlotTime";
import { Button, colors, themeStyles } from "./theme";

type Backend = Pick<ReturnType<typeof createNativeBackend>, "getAllProfiles"> & {
  marketplace: Pick<ReturnType<typeof createNativeBackend>["marketplace"],
    "getEvents" | "getApplications" | "getBookingHistory" | "invite" | "respondToInvitation">;
};
type Filter = "Open" | "Applied" | "Invited" | "Declined" | "Confirmed" | "Completed" | "Cancelled";
type Gig = {
  id: string;
  event?: LiveEvent;
  applications: GigApplication[];
  bookings: ConfirmedBooking[];
  filters: Filter[];
};
type Data = { events: LiveEvent[]; applications: GigApplication[]; bookings: ConfirmedBooking[]; profiles: Profile[] };
type State = { accountId?: string; backend?: Backend } & (
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "loaded"; data: Data }
);

const filters: Filter[] = ["Open", "Applied", "Invited", "Declined", "Confirmed", "Completed", "Cancelled"];

function buildGigs(data: Data, accountId: string): Gig[] {
  const applications = data.applications.filter((item) => item.bandId === accountId);
  const bookings = data.bookings.filter((item) => item.bandId === accountId);
  const available = filterAvailableEvents(data.events, {});
  const ids = new Set([...available.map((event) => event.id),
    ...applications.map((item) => item.eventId), ...bookings.map((item) => item.eventId)]);
  return [...ids].map((id) => {
    const event = data.events.find((item) => item.id === id);
    const ownApplications = applications.filter((item) => item.eventId === id);
    const ownBookings = bookings.filter((item) => item.eventId === id);
    const categories: Filter[] = [];
    if (event && available.some((item) => item.id === id) && ownApplications.length === 0) categories.push("Open");
    if (event?.status !== "completed" && ownApplications.some((item) => item.status === "pending")) categories.push("Applied");
    if (event?.status !== "completed" && ownApplications.some((item) => item.status === "invited")) categories.push("Invited");
    if (ownApplications.some((item) => item.status === "declined")) categories.push("Declined");
    if (event?.status !== "completed" && ownBookings.some((item) => item.status === "confirmed")) categories.push("Confirmed");
    if (event?.status === "completed" && (ownApplications.length > 0 || ownBookings.length > 0)) categories.push("Completed");
    if (event?.status === "cancelled" || ownApplications.some((item) => item.status === "cancelled") ||
      ownBookings.some((item) => item.status === "cancelled")) categories.push("Cancelled");
    return { id, event, applications: ownApplications, bookings: ownBookings, filters: categories };
  }).filter((gig) => gig.filters.length > 0 || gig.applications.length > 0 || gig.bookings.length > 0)
    .sort((a, b) => (a.event?.startsAt ?? a.bookings[0]?.startsAt ?? "")
      .localeCompare(b.event?.startsAt ?? b.bookings[0]?.startsAt ?? ""));
}

function BandGigsScreen({ account, backend, active = true, refreshVersion = 0, onApply, onViewBookings,
  onMarketplaceChanged, onMutationError }: {
  account: LocalAccount | undefined; backend: Backend; active?: boolean; refreshVersion?: number;
  onApply: (eventId: string, slotId: string) => void; onViewBookings: () => void;
  onMarketplaceChanged: () => void; onMutationError: (message: string) => void;
}) {
  const focused = useIsFocused() && active;
  const accountId = account?.accountType === "band" ? account.id : undefined;
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedFilters, setSelectedFilters] = useState<Filter[]>(filters);
  const [selectedId, setSelectedId] = useState<string>();

  useEffect(() => { setSelectedFilters(filters); setSelectedId(undefined); }, [accountId, backend]);
  useEffect(() => {
    if (!focused || !selectedId) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      setSelectedId(undefined);
      return true;
    });
    return () => subscription.remove();
  }, [focused, selectedId]);
  useEffect(() => {
    if (!focused || !accountId) return;
    let activeRequest = true;
    setState({ status: "loading", accountId, backend });
    void Promise.all([
      backend.marketplace.getEvents(), backend.marketplace.getApplications(),
      backend.marketplace.getBookingHistory(), backend.getAllProfiles(),
    ]).then(([events, applications, bookings, profiles]) => {
      if (activeRequest) setState({ status: "loaded", accountId, backend, data: { events, applications, bookings, profiles } });
    }).catch((cause: unknown) => {
      if (activeRequest) setState({ status: "error", accountId, backend,
        message: cause instanceof Error && cause.message ? cause.message : "Could not load gigs." });
    }).finally(() => {
      if (activeRequest) setRefreshing(false);
    });
    return () => { activeRequest = false; };
  }, [focused, accountId, backend, attempt, refreshVersion]);

  if (!accountId) return <ActivityIndicator color={colors.primary} accessibilityLabel="Loading account" />;
  const current = state.accountId === accountId && state.backend === backend;
  if (!current || state.status === "loading") return <ActivityIndicator color={colors.primary} accessibilityLabel="Loading gigs" />;
  if (state.status === "error") return <View style={styles.content}>
    <Text style={themeStyles.error} accessibilityLiveRegion="polite">{state.message}</Text>
    <Button color={colors.card} title="Retry gigs" onPress={() => setAttempt((value) => value + 1)} />
  </View>;

  const gigs = buildGigs(state.data, accountId);
  const selected = gigs.find((gig) => gig.id === selectedId);
  const profileName = (id: string | undefined, type: Profile["accountType"]) =>
    state.data.profiles.find((profile) => profile.id === id && profile.accountType === type)?.name;
  const title = (gig: Gig) => gig.event?.title ?? gig.bookings[0]?.eventTitle ??
    gig.applications.find((item) => item.booking)?.booking?.eventTitle ?? "Event details unavailable";
  const summary = (gig: Gig) => {
    const startsAt = gig.event?.startsAt ?? gig.bookings[0]?.startsAt;
    const promoterId = gig.event?.promoterId ?? gig.bookings[0]?.promoterId;
    const venueId = gig.event?.venueId ?? gig.bookings[0]?.venueId;
    return <>
      <Text style={[themeStyles.text, styles.heading]}>{title(gig)}</Text>
      <Text style={themeStyles.text}>Promoter: {profileName(promoterId, "promoter") ?? "Profile unavailable"}</Text>
      <Text style={themeStyles.text}>Venue: {venueId ? profileName(venueId, "venue") ?? "Profile unavailable" : "Not specified"}</Text>
      {startsAt && <Text style={themeStyles.text}>{formatDateTime(startsAt)}</Text>}
      {gig.event ? <Text style={themeStyles.text}>{gig.event.location}</Text>
        : <Text style={themeStyles.secondaryText}>Current event details unavailable.</Text>}
      {gig.event?.status === "cancelled" && <Text style={themeStyles.error}>Event cancelled</Text>}
      {gig.event?.status === "completed" && <Text style={themeStyles.text}>Event completed</Text>}
      {gig.applications.map((application) => <Text style={themeStyles.text} key={application.id}>
        {application.status === "pending" ? "Application pending - awaiting promoter response"
          : application.status === "invited" ? "Invitation - awaiting your response"
          : `Application ${application.status}`}
      </Text>)}
      {gig.bookings.map((booking) => <Text style={themeStyles.text} key={booking.id}>Booking {booking.status}</Text>)}
      {gig.applications.length === 0 && gig.bookings.length === 0 && <Text style={themeStyles.text}>Open</Text>}
    </>;
  };

  if (selected) {
    const event = selected.event;
    return <ApplicationsScreen account={account} marketplace={backend.marketplace} eventId={selected.id}
      onMarketplaceChanged={onMarketplaceChanged} onMutationError={onMutationError} onViewBookings={onViewBookings}
      header={<>
        <Button color={colors.card} title="Back to gigs" onPress={() => setSelectedId(undefined)} />
        <View style={styles.card}>
          {summary(selected)}
          {!!event?.description && <Text style={themeStyles.text}>{event.description}</Text>}
          {event?.slots.map((slot) => <View style={styles.slot} key={slot.id}>
            <Text style={themeStyles.text}>{formatSlotTime(slot)} - {formatSlotFee(slot.financialTerms)}</Text>
            <Text style={themeStyles.secondaryText}>{slot.status}</Text>
            {event.status === "open" && slot.status === "available" &&
              !selected.applications.some((item) => item.slotId === slot.id) &&
              <Button color={colors.primary} title="Apply" accessibilityLabel={`Apply for ${title(selected)}, ${formatSlotTime(slot)}`}
                onPress={() => onApply(event.id, slot.id)} />}
          </View>)}
          {selected.bookings.map((booking) => <Text style={themeStyles.text} key={booking.id}>
            Agreed terms: {formatFinancialTerms(booking.financialTerms)}
          </Text>)}
        </View>
      </>} />;
  }

  // Historical gigs may not match any individual status filter.
  const visible = selectedFilters.length === filters.length ? gigs
    : gigs.filter((gig) => selectedFilters.some((filter) => gig.filters.includes(filter)));
  return <View style={styles.container}>
    <View style={styles.filters} accessibilityLabel="Gig filters">
      {filters.map((item) => <View key={item} style={styles.filterCell}>
        <Button color={selectedFilters.includes(item) ? colors.primary : colors.card}
          title={item} style={styles.filterButton} textStyle={styles.filterLabel} accessibilityState={{ selected: selectedFilters.includes(item) }}
          onPress={() => setSelectedFilters((previous) => previous.includes(item)
            ? previous.filter((filter) => filter !== item) : [...previous, item])} />
      </View>)}
      <View style={styles.filterCell}>
        <Button color={colors.card} title="Paid" style={styles.filterButton} textStyle={styles.filterLabel} disabled
          accessibilityState={{ selected: false }} onPress={() => {}} />
      </View>
    </View>
    <ScrollView style={styles.list} contentContainerStyle={styles.content} refreshControl={
      <RefreshControl colors={[colors.primary]} progressBackgroundColor={colors.secondaryBackground}
        refreshing={refreshing} enabled={focused} onRefresh={() => {
          setRefreshing(true);
          setAttempt((value) => value + 1);
        }} />
    }>
      {selectedFilters.length > 0 && visible.length === 0 && <Text style={themeStyles.secondaryText}>No gigs in this filter.</Text>}
      {visible.map((gig) => <Pressable key={gig.id} accessibilityRole="button"
        accessibilityLabel={`Open gig ${title(gig)}`} onPress={() => setSelectedId(gig.id)} style={styles.card}>
        {summary(gig)}
      </Pressable>)}
    </ScrollView>
  </View>;
}

const styles = StyleSheet.create({
  container: { flex: 1, minHeight: 0 },
  filters: { flexDirection: "row", flexWrap: "wrap", paddingHorizontal: 12, paddingVertical: 4 },
  filterCell: { width: "25%", padding: 4 },
  filterButton: { width: "100%", paddingHorizontal: 1 },
  filterLabel: { fontSize: 11, alignSelf: "stretch" },
  list: { flex: 1 },
  content: { flexGrow: 1, padding: 24, gap: 12 },
  card: { padding: 16, gap: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, borderRadius: 8 },
  heading: { fontSize: 18, fontWeight: "bold" },
  slot: { padding: 8, gap: 6, borderWidth: 1, borderColor: colors.border, borderRadius: 4 },
});

export { BandGigsScreen };
