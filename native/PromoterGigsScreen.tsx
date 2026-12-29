import { useIsFocused } from "@react-navigation/native";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";

import type { ConfirmedBooking, GigApplication, LiveEvent, LocalAccount, Profile } from "../shared.types";
import type { createNativeBackend } from "./backend";
import { formatDate } from "./formatDateTime";
import { Button, colors, themeStyles } from "./theme";

type Backend = Pick<ReturnType<typeof createNativeBackend>, "getAllProfiles"> & {
  marketplace: Pick<ReturnType<typeof createNativeBackend>["marketplace"],
    "getEvents" | "getApplications" | "getConfirmedBookings">;
};
type Filter = "All gigs" | "Draft" | "Published / active" | "Completed" | "Cancelled";
type Resource<T> = { status: "loaded"; value: T } | { status: "error"; message: string };
type Data = {
  events: LiveEvent[]; applications: Resource<GigApplication[]>;
  bookings: Resource<ConfirmedBooking[]>; profiles: Resource<Profile[]>;
};
type State = { accountId?: string; backend?: Backend } & (
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "loaded"; data: Data }
);

const filters: Filter[] = ["All gigs", "Draft", "Published / active", "Completed", "Cancelled"];
const statuses: Record<Exclude<Filter, "All gigs">, LiveEvent["status"]> = {
  Draft: "draft", "Published / active": "open", Completed: "completed", Cancelled: "cancelled",
};
const labels: Record<LiveEvent["status"], string> = {
  draft: "DRAFT", open: "PUBLISHED / ACTIVE", completed: "COMPLETED", cancelled: "CANCELLED",
};

function resource<T, U>(result: PromiseSettledResult<T>, map: (value: T) => U, fallback: string): Resource<U> {
  return result.status === "fulfilled" ? { status: "loaded", value: map(result.value) }
    : { status: "error", message: result.reason instanceof Error && result.reason.message ? result.reason.message : fallback };
}

function PromoterGigsScreen({ account, backend, active = true, refreshVersion = 0, onCreate, onOpenGig }: {
  account: LocalAccount | undefined; backend: Backend; active?: boolean; refreshVersion?: number;
  onCreate: () => void; onOpenGig: (eventId: string) => void;
}) {
  const focused = useIsFocused() && active;
  const accountId = account?.accountType === "promoter" ? account.id : undefined;
  const [state, setState] = useState<State>({ status: "loading" });
  const [filter, setFilter] = useState<Filter>("All gigs");
  const [attempt, setAttempt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => { setFilter("All gigs"); }, [accountId, backend]);
  useEffect(() => {
    if (!focused || !accountId) return;
    let activeRequest = true;
    setState({ status: "loading", accountId, backend });
    void Promise.all([
      backend.marketplace.getEvents(),
      Promise.allSettled([
        backend.marketplace.getApplications(), backend.marketplace.getConfirmedBookings(), backend.getAllProfiles(),
      ]),
    ]).then(([events, [applications, bookings, profiles]]) => {
      if (!activeRequest) return;
      const ownedEvents = events.filter((event) => event.promoterId === accountId);
      const ownedIds = new Set(ownedEvents.map((event) => event.id));
      setState({ status: "loaded", accountId, backend, data: {
        events: ownedEvents,
        applications: resource(applications, (items) => items.filter((application) => ownedIds.has(application.eventId)),
          "Could not load applications."),
        bookings: resource(bookings, (items) => items.filter((booking) => booking.promoterId === accountId &&
          booking.status === "confirmed" && ownedEvents.some((event) => event.id === booking.eventId &&
            event.slots.some((slot) => slot.id === booking.slotId))), "Could not load confirmed bookings."),
        profiles: resource(profiles, (items) => items, "Could not load venues."),
      } });
    }).catch((cause: unknown) => {
      if (activeRequest) setState({ status: "error", accountId, backend,
        message: cause instanceof Error && cause.message ? cause.message : "Could not load your gigs." });
    }).finally(() => { if (activeRequest) setRefreshing(false); });
    return () => { activeRequest = false; };
  }, [focused, accountId, backend, attempt, refreshVersion]);

  if (!account) return <ActivityIndicator color={colors.primary} accessibilityLabel="Loading account" />;
  if (!accountId) return <Text style={themeStyles.text}>Only promoters can view these gigs.</Text>;
  const current = state.accountId === accountId && state.backend === backend;
  const data = current && state.status === "loaded" ? state.data : undefined;
  const visible = data?.events.filter((event) => filter === "All gigs" || event.status === statuses[filter])
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt)) ?? [];
  const errors = data && [data.applications, data.bookings, data.profiles]
    .filter((item) => item.status === "error");

  return <View style={styles.container}>
    <View style={styles.filters} accessibilityLabel="Gig filters">
      {filters.map((item) => <View key={item} style={styles.filterCell}>
        <Button color={filter === item ? colors.primary : colors.card} title={item} style={styles.filterButton}
          textStyle={styles.filterLabel} accessibilityState={{ selected: filter === item }} onPress={() => setFilter(item)} />
      </View>)}
      <View style={styles.filterCell}>
        <Button color={colors.primary} title="Create event" style={styles.filterButton}
          textStyle={styles.filterLabel} onPress={onCreate} />
      </View>
    </View>
    {(!current || state.status === "loading") && <ActivityIndicator color={colors.primary} accessibilityLabel="Loading your gigs" />}
    {current && state.status === "error" && <View style={styles.content}>
      <Text style={themeStyles.error} accessibilityLiveRegion="polite">{state.message}</Text>
      <Button color={colors.card} title="Retry gigs" onPress={() => setAttempt((value) => value + 1)} />
    </View>}
    {data && <ScrollView style={styles.list} contentContainerStyle={styles.content} refreshControl={
      <RefreshControl colors={[colors.primary]} progressBackgroundColor={colors.secondaryBackground}
        enabled={focused} refreshing={refreshing} onRefresh={() => { setRefreshing(true); setAttempt((value) => value + 1); }} />
    }>
      {!!errors?.length && <View style={styles.errors}>
        {errors.map((error, index) => <Text key={index} style={themeStyles.error} accessibilityLiveRegion="polite">
          {error.message}
        </Text>)}
        <Button color={colors.card} title="Retry gig details" onPress={() => setAttempt((value) => value + 1)} />
      </View>}
      {visible.length === 0 && <Text style={themeStyles.secondaryText}>No gigs in this filter.</Text>}
      {visible.map((event) => {
        const applications = data.applications.status === "loaded"
          ? data.applications.value.filter((application) => application.eventId === event.id) : undefined;
        const invitations = applications?.filter((application) => application.status === "invited").length;
        const pending = applications?.filter((application) => application.status === "pending").length;
        const bookings = data.bookings.status === "loaded"
          ? data.bookings.value.filter((booking) => booking.eventId === event.id) : undefined;
        const venue = event.venueId
          ? (data.profiles.status === "loaded"
            ? data.profiles.value.find((profile) => profile.id === event.venueId && profile.accountType === "venue")?.name
            : undefined) ?? "Venue unavailable"
          : "Venue TBC";
        const location = event.location.trim();
        const slotSummaries = event.slots.map((slot) => {
          const booking = bookings?.find((item) => item.slotId === slot.id);
          return `${slot.title}: ${slot.status === "available" ? "Unfilled" : slot.status === "filled"
            ? booking?.bandName ?? "Confirmed band unavailable" : "Cancelled"}`;
        });
        const applicationSummary = applications
          ? `Applications: ${applications.length} | Awaiting responses: ${invitations}`
          : "Applications unavailable";
        const venueSummary = [venue, location].filter(Boolean).join(", ");
        return <Pressable key={event.id} style={styles.card} accessibilityRole="button"
          accessibilityLabel={`Manage gig ${event.title}`}
          accessibilityHint={[labels[event.status], formatDate(event.startsAt), venueSummary, applicationSummary,
            pending ? `Applications awaiting review: ${pending}` : undefined, ...slotSummaries].filter(Boolean).join(". ")}
          onPress={() => onOpenGig(event.id)}>
          <Text style={[themeStyles.text, styles.status]}>{labels[event.status]}</Text>
          <View style={styles.summaryRow}>
            <Text style={[themeStyles.text, styles.summaryText]}>{formatDate(event.startsAt)}</Text>
            <Text style={[themeStyles.text, styles.summaryRight]}>{venueSummary}</Text>
          </View>
          <Text style={[themeStyles.text, styles.heading]}>{event.title}</Text>
          <Text style={themeStyles.secondaryText}>{applicationSummary}</Text>
          {!!pending && <Text style={themeStyles.secondaryText}>{`Applications awaiting review: ${pending}`}</Text>}
          {slotSummaries.map((summary, index) =>
            <Text key={event.slots[index].id} style={themeStyles.secondaryText}>{summary}</Text>)}
        </Pressable>;
      })}
    </ScrollView>}
  </View>;
}

const styles = StyleSheet.create({
  container: { flex: 1, minHeight: 0 },
  filters: { flexDirection: "row", flexWrap: "wrap", paddingHorizontal: 12, paddingVertical: 4 },
  filterCell: { width: "33.333%", padding: 4 },
  filterButton: { width: "100%", paddingHorizontal: 1 },
  filterLabel: { fontSize: 11 },
  list: { flex: 1 },
  content: { flexGrow: 1, padding: 24, gap: 12 },
  errors: { gap: 8 },
  card: { padding: 16, gap: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, borderRadius: 8 },
  status: { fontWeight: "bold" },
  summaryRow: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  summaryText: { flexShrink: 1 },
  summaryRight: { flexShrink: 1, textAlign: "right" },
  heading: { fontSize: 18, fontWeight: "bold" },
});

export { PromoterGigsScreen };
