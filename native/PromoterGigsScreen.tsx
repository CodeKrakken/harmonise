import { useIsFocused } from "@react-navigation/native";
import { useEffect, useRef, useState } from "react";
import type { ComponentRef } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";

import type { ConfirmedBooking, GigApplication, GigDraft, LiveEvent, LocalAccount, Profile } from "../shared.types";
import type { createNativeBackend } from "./backend";
import { ApplicationsScreen } from "./ApplicationsScreen";
import { EmptyGigTumbleweed } from "./EmptyGigTumbleweed";
import { formatDate, formatShortDateTime } from "./formatDateTime";
import { GigCardFaces } from "./GigCardFaces";
import { EventEditor, ManageEventsScreen } from "./ManageEventsScreen";
import { Button, colors, themeStyles } from "./theme";

type Backend = Pick<ReturnType<typeof createNativeBackend>, "getAllProfiles"> & {
  marketplace: Pick<ReturnType<typeof createNativeBackend>["marketplace"],
    "getEvents" | "getDrafts" | "getApplications" | "getConfirmedBookings" | "publish" | "edit" | "cancel" | "saveDraft" | "publishDraft" | "inviteToSlot" | "respondToInvitation">;
};
type Filter = "Draft" | "Published" | "Completed" | "Cancelled";
type Resource<T> = { status: "loaded"; value: T } | { status: "error"; message: string };
type Data = {
  events: LiveEvent[]; drafts: GigDraft[]; applications: Resource<GigApplication[]>;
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
  draft: colors.secondaryText, open: colors.amber, completed: colors.background, cancelled: colors.error,
};

function resource<T, U>(result: PromiseSettledResult<T>, map: (value: T) => U, fallback: string): Resource<U> {
  return result.status === "fulfilled" ? { status: "loaded", value: map(result.value) }
    : { status: "error", message: result.reason instanceof Error && result.reason.message ? result.reason.message : fallback };
}

function PromoterGigsScreen({ account, backend, active = true, refreshVersion = 0,
  onMarketplaceChanged, onMutationError }: {
  account: LocalAccount | undefined; backend: Backend; active?: boolean; refreshVersion?: number;
  onMarketplaceChanged: () => void; onMutationError: (message: string) => void;
}) {
  const focused = useIsFocused() && active;
  const accountId = account?.accountType === "promoter" ? account.id : undefined;
  const [state, setState] = useState<State>({ status: "loading" });
  const [selectedFilters, setSelectedFilters] = useState<Filter[]>(filters);
  const [selectedId, setSelectedId] = useState<string>();
  const [editingEvent, setEditingEvent] = useState<LiveEvent>();
  const [editingDraft, setEditingDraft] = useState<GigDraft>();
  const [cancelDraftId, setCancelDraftId] = useState<string>();
  const [draftCancelling, setDraftCancelling] = useState(false);
  const [creation, setCreation] = useState<{ accountId: string; backend: Backend }>();
  const [editorBusy, setEditorBusy] = useState(false);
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
    setSelectedFilters(filters); setSelectedId(undefined); setEditingEvent(undefined); setEditingDraft(undefined);
    setCancelDraftId(undefined); setDraftCancelling(false); setCreation(undefined); setEditorBusy(false); setNotice("");
  }, [accountId, backend]);
  useEffect(() => {
    if (!focused || !accountId) return;
    let activeRequest = true;
    setState({ status: "loading", accountId, backend });
    void Promise.all([
      backend.marketplace.getEvents(),
      backend.marketplace.getDrafts(),
      Promise.allSettled([
        backend.marketplace.getApplications(), backend.marketplace.getConfirmedBookings(), backend.getAllProfiles(),
      ]),
    ]).then(([events, drafts, [applications, bookings, profiles]]) => {
      if (!activeRequest) return;
      const ownedEvents = events.filter((event) => event.promoterId === accountId);
      const ownedIds = new Set(ownedEvents.map((event) => event.id));
      setState({ status: "loaded", accountId, backend, data: {
        events: ownedEvents,
        drafts: drafts.filter((draft) => draft.promoterId === accountId),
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
  const visibleDrafts = data?.drafts.filter((draft) =>
    selectedFilters.includes(draft.status === "draft" ? "Draft" : "Cancelled")) ?? [];
  const errors = data && [data.applications, data.bookings, data.profiles]
    .filter((item) => item.status === "error");
  const creating = creation?.accountId === accountId && creation.backend === backend;
  const editing = current && (editingEvent?.promoterId === accountId || editingDraft?.promoterId === accountId);
  const editorOpen = creating || editing;
  const isCurrentAccount = () => identity.current.accountId === accountId && identity.current.backend === backend;

  return <View style={styles.container}>
    <View style={styles.filters} accessibilityLabel="Gig filters">
      {filters.map((item) => <View key={item} style={styles.filterCell}>
        <Button color={selectedFilters.includes(item) ? colors.filter : colors.card} title={item}
          style={[styles.filterButton, editorOpen && styles.disabledFilter]} disabled={editorOpen}
          textStyle={styles.filterLabel} fitText accessibilityState={{ selected: selectedFilters.includes(item) }}
          onPress={() => {
            setSelectedId(undefined);
            setEditingEvent(undefined);
            setEditingDraft(undefined);
            setSelectedFilters((previous) => previous.includes(item)
              ? previous.filter((filter) => filter !== item) : [...previous, item]);
          }} />
      </View>)}
    </View>
    <View style={styles.createRow}>
      <View style={styles.filterCell}>
        <Button color={editorOpen ? colors.primary : colors.successButton} title={editorOpen ? "Cancel" : "New gig"}
          disabled={editorBusy} style={styles.filterButton}
          textStyle={styles.createLabel} fitText onPress={() => {
            if (editorBusy) return;
            if (editorOpen) {
              setCreation(undefined);
              setEditingEvent(undefined);
              setEditingDraft(undefined);
              return;
            }
            setSelectedId(undefined);
            setNotice("");
            setCreation({ accountId, backend });
            listRef.current?.scrollTo({ y: 0, animated: true });
          }} />
      </View>
    </View>
    <ScrollView ref={listRef} style={styles.list} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" refreshControl={
      <RefreshControl colors={[colors.primary]} progressBackgroundColor={colors.secondaryBackground}
        enabled={focused && !editing} refreshing={refreshing} onRefresh={() => { setRefreshing(true); setAttempt((value) => value + 1); }} />
    }>
      {creating && <View style={styles.card} testID="new-gig-card">
        <EventEditor account={account} marketplace={backend.marketplace} focused={focused} inline scrollRef={listRef}
          onBusyChange={(busy) => { if (mounted.current && isCurrentAccount()) setEditorBusy(busy); }}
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
      {data && !creating && selectedFilters.length > 0 && visible.length === 0 && visibleDrafts.length === 0 && <EmptyGigTumbleweed active={focused} />}
      {data && visibleDrafts.map((draft) => {
        const title = draft.data.title.trim() || "Untitled draft";
        const date = draft.data.dateParts;
        const dateSummary = date.day && date.month && date.year
          ? `${date.day}/${date.month}/${date.year}` : "Date TBC";
        if (editingDraft?.id === draft.id) return <View key={draft.id} style={styles.card}>
          <EventEditor account={account} marketplace={backend.marketplace} initialDraft={editingDraft} focused={focused} inline scrollRef={listRef}
            onBusyChange={(busy) => { if (mounted.current && isCurrentAccount()) setEditorBusy(busy); }}
            onCancel={() => setEditingDraft(undefined)}
            onSaveFailed={(message) => { if (isCurrentAccount()) onMutationError(message); }}
            onSaved={(message) => {
              if (!isCurrentAccount()) return;
              onMarketplaceChanged();
              if (mounted.current) { setEditingDraft(undefined); setNotice(message); setAttempt((value) => value + 1); }
            }} />
        </View>;
        const expanded = selectedId === draft.id;
        return <View key={draft.id} style={styles.card}>
          <Pressable accessibilityRole="button" accessibilityLabel={`Open gig ${title}`}
            accessibilityState={{ expanded }} style={styles.summary}
            onPress={() => setSelectedId((previous) => previous === draft.id ? undefined : draft.id)}>
            <View style={styles.statusRow}><Text style={[styles.status, { color: statusColors[draft.status] }]}>
              {labels[draft.status]}
            </Text></View>
            <View style={styles.summaryRow}>
              <Text style={[themeStyles.text, styles.summaryText]}>{dateSummary}</Text>
              <Text style={[themeStyles.text, styles.summaryRight]}>{draft.data.location.trim() || "Venue TBC"}</Text>
            </View>
            <Text style={[themeStyles.text, styles.heading]}>{title}</Text>
          </Pressable>
          {expanded && <View style={styles.details}>
            {!!draft.data.description && <Text style={themeStyles.text}>{draft.data.description}</Text>}
            {draft.status === "draft" && (cancelDraftId === draft.id ? <>
              <Text style={themeStyles.text}>Cancel this draft?</Text>
              <Button color={colors.primary} title="Confirm" disabled={draftCancelling} onPress={() => {
                if (draftCancelling) return;
                setDraftCancelling(true);
                void backend.marketplace.cancel(draft.id).then(() => {
                  if (isCurrentAccount()) {
                    onMarketplaceChanged();
                    if (mounted.current) { setCancelDraftId(undefined); setNotice("Draft cancelled."); setAttempt((value) => value + 1); }
                  }
                }).catch((cause: unknown) => {
                  if (isCurrentAccount()) onMutationError(cause instanceof Error ? cause.message : "Could not cancel draft.");
                }).finally(() => { if (mounted.current && isCurrentAccount()) setDraftCancelling(false); });
              }} />
              <Button color={colors.card} title="Keep" disabled={draftCancelling} onPress={() => setCancelDraftId(undefined)} />
            </> : <>
              <Button color={colors.amberButton} title="Edit" onPress={() => { setEditingDraft(draft); setSelectedId(undefined); }} />
              <Button color={colors.primary} title="Cancel" onPress={() => setCancelDraftId(draft.id)} />
            </>)}
          </View>}
        </View>;
      })}
      {data && visible.map((event) => {
        const applications = data.applications.status === "loaded"
          ? data.applications.value.filter((application) => application.eventId === event.id) : undefined;
        const bookings = data.bookings.status === "loaded"
          ? data.bookings.value.filter((booking) => booking.eventId === event.id) : undefined;
        const venue = event.venueId
          ? (data.profiles.status === "loaded"
            ? data.profiles.value.find((profile) => profile.id === event.venueId && profile.accountType === "venue")?.name
            : undefined) ?? "Venue unavailable"
          : undefined;
        const location = event.location?.trim() ?? "";
        const venueSummary = [venue, location].filter(Boolean).join(", ") || "Venue TBC";
        const expanded = selectedId === event.id;
        const hasCancellation = !!event.cancelledAt && Number.isFinite(Date.parse(event.cancelledAt));
        const hint = [labels[event.status], formatDate(event.startsAt), venueSummary].join(". ");
        if (editingEvent?.id === event.id) return <View key={event.id} style={styles.card}>
          <EventEditor account={account} marketplace={backend.marketplace} initialEvent={editingEvent} focused={focused} inline scrollRef={listRef}
            onBusyChange={(busy) => { if (mounted.current && isCurrentAccount()) setEditorBusy(busy); }}
            onCancel={() => setEditingEvent(undefined)}
            onSaveFailed={(message) => { if (isCurrentAccount()) onMutationError(message); }}
            onSaved={(message) => {
              if (!isCurrentAccount()) return;
              onMarketplaceChanged();
              if (mounted.current) {
                setEditingEvent(undefined);
                setNotice(message);
                setAttempt((value) => value + 1);
              }
            }} />
        </View>;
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
            front={<View style={styles.details} pointerEvents="box-none">
              {!!event.description && <Text pointerEvents="none" style={themeStyles.text}>{event.description}</Text>}
              <ManageEventsScreen account={account} marketplace={backend.marketplace} eventId={event.id} embedded active={focused}
                onEditInPlace={setEditingEvent}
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
            back={<View style={styles.updates} pointerEvents="box-none">
              <ApplicationsScreen account={account} marketplace={backend.marketplace} eventId={event.id}
                embedded promoterGigList bookings={bookings} active={focused} eventCancelled={event.status === "cancelled"}
                onMarketplaceChanged={() => {
                  if (!isCurrentAccount()) return;
                  onMarketplaceChanged();
                  if (mounted.current) setAttempt((value) => value + 1);
                }}
                onMutationError={(message) => { if (isCurrentAccount()) onMutationError(message); }} />
              {hasCancellation && event.cancelledAt && <Text pointerEvents="none" style={themeStyles.secondaryText}>
                Gig cancelled at {formatShortDateTime(event.cancelledAt)}
              </Text>}
            </View>} hasUpdates={applications === undefined || !!applications.length || !!bookings?.length || hasCancellation}
            interactiveBack onClose={() => setSelectedId(undefined)} />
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
  disabledFilter: { backgroundColor: colors.card, borderColor: colors.border },
  filterLabel: { fontSize: 11, alignSelf: "stretch", color: colors.text },
  createRow: { flexDirection: "row", justifyContent: "center", paddingHorizontal: 12, paddingBottom: 4 },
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
