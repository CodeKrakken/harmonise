import { useIsFocused } from "@react-navigation/native";
import { useEffect, useRef, useState } from "react";
import type { ComponentRef } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";

import type { ConfirmedBooking, GigApplication, LiveEvent, LocalAccount, Profile } from "../shared.types";
import type { createNativeBackend } from "./backend";
import { EmptyGigTumbleweed } from "./EmptyGigTumbleweed";
import { formatDate, formatShortDateTime } from "./formatDateTime";
import { GigCardFaces } from "./GigCardFaces";
import { EventEditor, ManageEventsScreen } from "./ManageEventsScreen";
import { Button, colors, themeStyles } from "./theme";

type Backend = Pick<ReturnType<typeof createNativeBackend>, "getAllProfiles"> & {
  marketplace: Pick<ReturnType<typeof createNativeBackend>["marketplace"],
    "getEvents" | "getApplications" | "getConfirmedBookings" | "publish" | "edit" | "cancel">;
};
type Filter = "Draft" | "Published" | "Completed" | "Cancelled";
type Update = { key: string; label: string; at?: string; message?: string; author?: string };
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

const filters: Filter[] = ["Draft", "Published", "Cancelled", "Completed"];
const statuses: Record<Filter, LiveEvent["status"]> = {
  Draft: "draft", Published: "open", Completed: "completed", Cancelled: "cancelled",
};
const labels: Record<LiveEvent["status"], string> = {
  draft: "DRAFT", open: "PUBLISHED", completed: "COMPLETED", cancelled: "CANCELLED",
};
const statusColors: Record<LiveEvent["status"], string> = {
  draft: colors.secondaryText, open: "#FFBF47", completed: colors.background, cancelled: colors.error,
};

function gigUpdates(event: LiveEvent, applications: GigApplication[] | undefined,
  bookings: ConfirmedBooking[] | undefined): Update[] {
  const updates: Update[] = [];
  for (const application of applications ?? []) {
    updates.push({ key: `applied-${application.id}`, label: `${application.bandName} applied`,
      at: application.createdAt, message: application.message.trim() || undefined, author: application.bandName });
    if (application.invitedAt) updates.push({ key: `invited-${application.id}`,
      label: `${application.bandName} invited`, at: application.invitedAt });
    if (application.respondedAt && !bookings?.some((booking) => booking.applicationId === application.id)) {
      updates.push({ key: `responded-${application.id}`,
        label: `${application.bandName}: ${application.status === "declined" ? "declined" : "confirmed"}`,
        at: application.respondedAt });
    }
  }
  for (const booking of bookings ?? []) updates.push({ key: `confirmed-${booking.id}`,
    label: `${booking.bandName}: confirmed`, at: booking.confirmedAt });
  if (event.cancelledAt) updates.push({ key: "cancelled", label: "Cancelled", at: event.cancelledAt });
  return updates.filter((item) => item.message || (item.at && Number.isFinite(Date.parse(item.at))))
    .sort((a, b) => {
      const aTime = a.at ? Date.parse(a.at) : NaN;
      const bTime = b.at ? Date.parse(b.at) : NaN;
      return (Number.isFinite(aTime) ? aTime : Infinity) - (Number.isFinite(bTime) ? bTime : Infinity);
    });
}

function resource<T, U>(result: PromiseSettledResult<T>, map: (value: T) => U, fallback: string): Resource<U> {
  return result.status === "fulfilled" ? { status: "loaded", value: map(result.value) }
    : { status: "error", message: result.reason instanceof Error && result.reason.message ? result.reason.message : fallback };
}

function PromoterGigsScreen({ account, backend, active = true, refreshVersion = 0,
  onMarketplaceChanged, onMutationError, onViewApplications, onViewBookings }: {
  account: LocalAccount | undefined; backend: Backend; active?: boolean; refreshVersion?: number;
  onMarketplaceChanged: () => void; onMutationError: (message: string) => void;
  onViewApplications: (eventId: string, view: "all" | "invitations") => void;
  onViewBookings: (eventId: string) => void;
}) {
  const focused = useIsFocused() && active;
  const accountId = account?.accountType === "promoter" ? account.id : undefined;
  const [state, setState] = useState<State>({ status: "loading" });
  const [selectedFilters, setSelectedFilters] = useState<Filter[]>(filters);
  const [selectedId, setSelectedId] = useState<string>();
  const [creation, setCreation] = useState<{ accountId: string; backend: Backend }>();
  const [notice, setNotice] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const listRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const mounted = useRef(true);
  const identity = useRef({ accountId, backend });
  identity.current = { accountId, backend };

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    setSelectedFilters(filters); setSelectedId(undefined); setCreation(undefined); setNotice("");
  }, [accountId, backend]);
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
  const visible = data?.events.filter((event) => selectedFilters.some((filter) => event.status === statuses[filter]))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt)) ?? [];
  const errors = data && [data.applications, data.bookings, data.profiles]
    .filter((item) => item.status === "error");
  const creating = creation?.accountId === accountId && creation.backend === backend;
  const isCurrentAccount = () => identity.current.accountId === accountId && identity.current.backend === backend;

  return <View style={styles.container}>
    <View style={styles.filters} accessibilityLabel="Gig filters">
      {filters.map((item) => <View key={item} style={styles.filterCell}>
        <Button color={selectedFilters.includes(item) ? colors.filter : colors.card} title={item} style={styles.filterButton}
          textStyle={styles.filterLabel} fitText accessibilityState={{ selected: selectedFilters.includes(item) }}
          onPress={() => {
            setSelectedId(undefined);
            setSelectedFilters((previous) => previous.includes(item)
              ? previous.filter((filter) => filter !== item) : [...previous, item]);
          }} />
      </View>)}
    </View>
    <View style={styles.createRow}>
      <View style={styles.filterCell}>
        <Button color={colors.primary} title="New gig" style={[styles.filterButton, styles.createButton]}
          textStyle={styles.createLabel} fitText onPress={() => {
            setSelectedId(undefined);
            setNotice("");
            setCreation((previous) => previous?.accountId === accountId && previous.backend === backend
              ? previous : { accountId, backend });
            listRef.current?.scrollTo({ y: 0, animated: true });
          }} />
      </View>
    </View>
    <ScrollView ref={listRef} style={styles.list} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" refreshControl={
      <RefreshControl colors={[colors.primary]} progressBackgroundColor={colors.secondaryBackground}
        enabled={focused} refreshing={refreshing} onRefresh={() => { setRefreshing(true); setAttempt((value) => value + 1); }} />
    }>
      {creating && <View style={styles.card} testID="new-gig-card">
        <EventEditor account={account} marketplace={backend.marketplace} focused={focused} inline
          onCancel={() => setCreation(undefined)}
          onSaveFailed={(message) => { if (isCurrentAccount()) onMutationError(message); }}
          onSaved={(message) => {
            if (!isCurrentAccount()) return;
            onMarketplaceChanged();
            if (mounted.current) {
              setCreation(undefined);
              setNotice(message);
              setAttempt((value) => value + 1);
            }
          }} />
      </View>}
      {!!notice && <Text style={themeStyles.success} accessibilityLiveRegion="polite">{notice}</Text>}
      {(!current || state.status === "loading") && <ActivityIndicator color={colors.primary} accessibilityLabel="Loading your gigs" />}
      {current && state.status === "error" && <View style={styles.errors}>
        <Text style={themeStyles.error} accessibilityLiveRegion="polite">{state.message}</Text>
        <Button color={colors.card} title="Retry gigs" onPress={() => setAttempt((value) => value + 1)} />
      </View>}
      {!!errors?.length && <View style={styles.errors}>
        {errors.map((error, index) => <Text key={index} style={themeStyles.error} accessibilityLiveRegion="polite">
          {error.message}
        </Text>)}
        <Button color={colors.card} title="Retry gig details" onPress={() => setAttempt((value) => value + 1)} />
      </View>}
      {data && !creating && selectedFilters.length > 0 && visible.length === 0 && <EmptyGigTumbleweed active={focused} />}
      {data && visible.map((event) => {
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
          : undefined;
        const location = event.location.trim();
        const slotSummaries = event.slots.map((slot) => {
          const booking = bookings?.find((item) => item.slotId === slot.id);
          return `${slot.title}: ${slot.status === "available" ? "Unfilled" : slot.status === "filled"
            ? booking?.bandName ?? "Confirmed band unavailable" : "Cancelled"}`;
        });
        const applicationSummary = applications
          ? `Applications: ${applications.length} | Awaiting responses: ${invitations}`
          : "Applications unavailable";
        const venueSummary = [venue, location].filter(Boolean).join(", ") || "Venue TBC";
        const expanded = selectedId === event.id;
        const history = gigUpdates(event, applications, bookings);
        const hint = [labels[event.status], formatDate(event.startsAt), venueSummary, applicationSummary,
          pending ? `Applications awaiting review: ${pending}` : undefined, ...slotSummaries].filter(Boolean).join(". ");
        const header = (action?: { showBack: boolean; flip: () => void }) =>
          <Pressable accessibilityRole="button" accessibilityLabel={`Open gig ${event.title}`}
            accessibilityHint={action ? `${hint}. Swipe left or right for ${action.showBack ? "details" : "updates"}, or use accessibility actions.` : hint}
            accessibilityActions={action ? [action.showBack
              ? { name: "showDetails", label: "Show gig details" }
              : { name: "showUpdates", label: "Show updates" }] : undefined}
            onAccessibilityAction={action ? (accessibilityEvent) => {
              if (accessibilityEvent.nativeEvent.actionName === (action.showBack ? "showDetails" : "showUpdates")) action.flip();
            } : undefined} accessibilityState={{ expanded }}
            onPress={() => setSelectedId((previous) => previous === event.id ? undefined : event.id)} style={styles.summary}>
            <View style={styles.statusRow}>
              <Text style={[styles.status, { color: statusColors[event.status] },
                event.status === "completed" && styles.completedStatus]}>{labels[event.status]}</Text>
            </View>
            <View style={styles.summaryRow}>
              <Text style={[themeStyles.text, styles.summaryText]} numberOfLines={1}>{formatDate(event.startsAt)}</Text>
              <Text style={[themeStyles.text, styles.summaryRight]} numberOfLines={1}>{venueSummary}</Text>
            </View>
            <Text style={[themeStyles.text, styles.heading]} numberOfLines={1}>{event.title}</Text>
          </Pressable>;
        return <View key={event.id} style={styles.card}>
          <GigCardFaces header={header} expanded={expanded}
            front={<View style={styles.details}>
              {!!event.description && <Text style={themeStyles.text}>{event.description}</Text>}
              <Text style={themeStyles.secondaryText}>{applicationSummary}</Text>
              {!!pending && <Text style={themeStyles.secondaryText}>{`Applications awaiting review: ${pending}`}</Text>}
              <ManageEventsScreen account={account} marketplace={backend.marketplace} eventId={event.id} embedded active={focused}
                onViewApplications={onViewApplications} onViewBookings={onViewBookings}
                onSaveFailed={(message) => { if (isCurrentAccount()) onMutationError(message); }}
                onEventChanged={(message) => {
                  if (!isCurrentAccount()) return;
                  onMarketplaceChanged();
                  if (mounted.current) {
                    if (message) setNotice(message);
                    setAttempt((value) => value + 1);
                  }
                }} />
            </View>}
            back={<View style={styles.updates}>
              {history.map((update) => <View key={update.key}>
                {update.message && <Text style={themeStyles.secondaryText}>{`${update.author} - "${update.message}"`}</Text>}
                {update.at && Number.isFinite(Date.parse(update.at)) && <Text style={themeStyles.secondaryText}>
                  {update.message ? formatShortDateTime(update.at) : `${update.label} at ${formatShortDateTime(update.at)}`}
                </Text>}
              </View>)}
            </View>} hasUpdates={history.length > 0} onClose={() => setSelectedId(undefined)} />
        </View>;
      })}
    </ScrollView>
  </View>;
}

const styles = StyleSheet.create({
  container: { flex: 1, minHeight: 0 },
  filters: { flexDirection: "row", paddingHorizontal: 12, paddingVertical: 4 },
  filterCell: { width: "25%", padding: 4 },
  filterButton: { width: "100%", paddingHorizontal: 1 },
  filterLabel: { fontSize: 11, alignSelf: "stretch" },
  createRow: { flexDirection: "row", justifyContent: "center", paddingHorizontal: 12, paddingBottom: 4 },
  createButton: { backgroundColor: "#187642", borderColor: "#0B4928", borderWidth: 2 },
  createLabel: { fontSize: 14, alignSelf: "stretch" },
  list: { flex: 1 },
  content: { flexGrow: 1, padding: 24, gap: 12 },
  errors: { gap: 8 },
  card: { padding: 16, gap: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, borderRadius: 8 },
  summary: { gap: 4 },
  statusRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  status: { fontWeight: "bold" },
  completedStatus: { backgroundColor: colors.secondaryText, paddingHorizontal: 4, borderRadius: 2 },
  summaryRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  summaryText: { flexShrink: 1 },
  summaryRight: { flexShrink: 1, textAlign: "right" },
  heading: { fontSize: 18, fontWeight: "bold" },
  details: { gap: 8 },
  updates: { gap: 6 },
});

export { PromoterGigsScreen };
