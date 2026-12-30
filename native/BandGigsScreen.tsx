import { useIsFocused } from "@react-navigation/native";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ActivityIndicator, BackHandler, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { filterAvailableEvents } from "../shared.functions";
import type { ConfirmedBooking, GigApplication, LiveEvent, LocalAccount, Profile, Reputation } from "../shared.types";
import { ApplicationsScreen } from "./ApplicationsScreen";
import { EmptyGigTumbleweed } from "./EmptyGigTumbleweed";
import { GigCardFaces } from "./GigCardFaces";
import type { createNativeBackend } from "./backend";
import { formatDate, formatShortDateTime } from "./formatDateTime";
import { formatSlotFee } from "./formatSlotFee";
import { formatSlotTime } from "./formatSlotTime";
import { Button, colors, themeStyles } from "./theme";

type Backend = Pick<ReturnType<typeof createNativeBackend>, "getAllProfiles"> & {
  reviews: Pick<ReturnType<typeof createNativeBackend>["reviews"], "getReputationFor">;
  marketplace: Pick<ReturnType<typeof createNativeBackend>["marketplace"],
    "getEvents" | "getApplications" | "getBookingHistory" | "apply" | "invite" | "respondToInvitation">;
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
type Rating = { status: "loaded"; reputation: Reputation } | { status: "error"; message: string };
type RatingsState = { accountId: string; backend: Backend; data: Data; ratings: Record<string, Rating> };
type GigUpdate = { key: string; label: string; at?: string; message?: string };

const filters: Filter[] = ["Open", "Applied", "Invited", "Declined", "Confirmed", "Completed", "Cancelled"];
const statusColors: Record<Filter | "Paid", string> = {
  Open: colors.amber, Applied: colors.amber, Invited: colors.success, Declined: colors.error,
  Confirmed: colors.success, Completed: colors.background, Cancelled: colors.error, Paid: "#FFD700",
};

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
    if (!categories.includes("Declined") && (event?.status === "cancelled" ||
      ownApplications.some((item) => item.status === "cancelled") ||
      ownBookings.some((item) => item.status === "cancelled"))) categories.push("Cancelled");
    return { id, event, applications: ownApplications, bookings: ownBookings, filters: categories };
  }).filter((gig) => gig.filters.length > 0 || gig.applications.length > 0 || gig.bookings.length > 0)
    .sort((a, b) => (a.event?.startsAt ?? a.bookings[0]?.startsAt ?? "")
      .localeCompare(b.event?.startsAt ?? b.bookings[0]?.startsAt ?? ""));
}

function gigUpdates(gig: Gig): GigUpdate[] {
  const updates: GigUpdate[] = [];
  for (const application of gig.applications) {
    updates.push({ key: `applied-${application.id}`, label: "Applied", at: application.createdAt,
      message: application.message.trim() || undefined });
    if (application.invitedAt || application.status === "invited" || application.status === "accepted" ||
      (application.status === "cancelled" &&
        (application.statusBeforeCancellation === "invited" || application.statusBeforeCancellation === "accepted"))) {
      updates.push({ key: `invited-${application.id}`, label: "Invited", at: application.invitedAt });
    }
    if (application.status === "declined") {
      updates.push({ key: `declined-${application.id}`, label: "Declined", at: application.respondedAt });
    }
  }
  const bookings = new Map<string, ConfirmedBooking>();
  for (const booking of [...gig.bookings, ...gig.applications.flatMap((application) =>
    application.booking ? [application.booking] : [])]) bookings.set(booking.id, booking);
  for (const booking of bookings.values()) {
    updates.push({ key: `confirmed-${booking.id}`, label: "Confirmed", at: booking.confirmedAt });
  }
  for (const application of gig.applications) {
    if ((application.status === "accepted" ||
      (application.status === "cancelled" && application.statusBeforeCancellation === "accepted")) &&
      ![...bookings.values()].some((booking) => booking.applicationId === application.id)) {
      updates.push({ key: `confirmed-application-${application.id}`, label: "Confirmed", at: application.respondedAt });
    }
  }
  if (gig.event?.status === "cancelled" || gig.applications.some((item) => item.status === "cancelled") ||
    [...bookings.values()].some((item) => item.status === "cancelled")) {
    updates.push({ key: "cancelled", label: "Cancelled", at: gig.event?.cancelledAt });
  }
  const visible = updates.filter((item) => item.message || (item.at && Number.isFinite(Date.parse(item.at))));
  visible.sort((a, b) => {
    const aTime = a.at ? Date.parse(a.at) : NaN;
    const bTime = b.at ? Date.parse(b.at) : NaN;
    return (Number.isFinite(aTime) ? aTime : Infinity) - (Number.isFinite(bTime) ? bTime : Infinity);
  });
  return visible;
}

function BandGigsScreen({ account, backend, active = true, refreshVersion = 0, onViewBookings,
  onMarketplaceChanged, onMutationError }: {
  account: LocalAccount | undefined; backend: Backend; active?: boolean; refreshVersion?: number;
  onViewBookings: () => void;
  onMarketplaceChanged: () => void; onMutationError: (message: string) => void;
}) {
  const focused = useIsFocused() && active;
  const accountId = account?.accountType === "band" ? account.id : undefined;
  const [state, setState] = useState<State>({ status: "loading" });
  const [ratingsState, setRatingsState] = useState<RatingsState>();
  const [attempt, setAttempt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedFilters, setSelectedFilters] = useState<Filter[]>(filters);
  const [selectedId, setSelectedId] = useState<string>();
  const [filterWidth, setFilterWidth] = useState<number>();
  const [draft, setDraft] = useState<{ gigId: string; slotId: string; message: string }>();
  const [applicationOpenFor, setApplicationOpenFor] = useState<string>();
  const [applicationBusy, setApplicationBusy] = useState(false);
  const [applicationError, setApplicationError] = useState("");
  const [applicationNotice, setApplicationNotice] = useState("");
  const working = useRef(false);
  const refreshAfterMutation = useRef(false);
  const mounted = useRef(true);
  const latest = useRef({ accountId, backend, focused, selectedId, state, draft, applicationOpenFor });
  latest.current = { accountId, backend, focused, selectedId, state, draft, applicationOpenFor };

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    setSelectedFilters(filters);
    setSelectedId(undefined);
    setDraft(undefined);
    setApplicationOpenFor(undefined);
    setApplicationBusy(false);
    setApplicationError("");
    setApplicationNotice("");
    working.current = false;
    refreshAfterMutation.current = false;
  }, [accountId, backend]);
  useEffect(() => { setApplicationOpenFor(undefined); }, [selectedId]);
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
    const releasesMutation = refreshAfterMutation.current;
    setState({ status: "loading", accountId, backend });
    void Promise.all([
      backend.marketplace.getEvents(), backend.marketplace.getApplications(),
      backend.marketplace.getBookingHistory(), backend.getAllProfiles(),
    ]).then(([events, applications, bookings, profiles]) => {
      if (activeRequest) {
        setState({ status: "loaded", accountId, backend, data: { events, applications, bookings, profiles } });
        if (releasesMutation) { refreshAfterMutation.current = false; working.current = false; setApplicationBusy(false); }
      }
    }).catch((cause: unknown) => {
      if (activeRequest) {
        setState({ status: "error", accountId, backend,
          message: cause instanceof Error && cause.message ? cause.message : "Could not load gigs." });
        if (releasesMutation) { refreshAfterMutation.current = false; working.current = false; setApplicationBusy(false); }
      }
    }).finally(() => {
      if (activeRequest) setRefreshing(false);
    });
    return () => { activeRequest = false; };
  }, [focused, accountId, backend, attempt, refreshVersion]);

  useEffect(() => {
    if (!focused || !accountId || state.status !== "loaded" || state.accountId !== accountId || state.backend !== backend) return;
    let activeRequest = true;
    const data = state.data;
    const promoterIds = [...new Set(buildGigs(data, accountId)
      .map((gig) => gig.event?.promoterId ?? gig.bookings[0]?.promoterId)
      .filter((id): id is string => !!id))];
    setRatingsState({ accountId, backend, data, ratings: {} });
    for (const id of promoterIds) {
      void backend.reviews.getReputationFor(id).then((reputation) => {
        if (activeRequest) setRatingsState((current) => current?.data === data && current.accountId === accountId &&
          current.backend === backend
          ? { ...current, ratings: { ...current.ratings, [id]: { status: "loaded", reputation } } } : current);
      }).catch((cause: unknown) => {
        if (activeRequest) setRatingsState((current) => current?.data === data && current.accountId === accountId &&
          current.backend === backend
          ? { ...current, ratings: { ...current.ratings, [id]: { status: "error",
            message: cause instanceof Error && cause.message ? cause.message : "Could not load promoter rating." } } } : current);
      });
    }
    return () => { activeRequest = false; };
  }, [focused, accountId, backend, state]);

  async function submitApplication(): Promise<void> {
    const current = latest.current;
    const application = current.draft;
    if (working.current || !current.focused || !current.accountId || !application ||
      current.selectedId !== application.gigId || current.applicationOpenFor !== application.gigId ||
      current.state.status !== "loaded" ||
      current.state.accountId !== current.accountId || current.state.backend !== current.backend) return;
    const event = current.state.data.events.find((item) => item.id === application.gigId);
    const slot = event?.slots.find((item) => item.id === application.slotId);
    if (!event || event.status !== "open" || !slot || slot.status !== "available" ||
      current.state.data.applications.some((item) => item.eventId === event.id && item.bandId === current.accountId)) return;
    working.current = true;
    setApplicationBusy(true);
    setApplicationError("");
    setApplicationNotice("");
    try {
      await current.backend.marketplace.apply(crypto.randomUUID(), slot.id, application.message.trim());
      if (mounted.current && latest.current.accountId === current.accountId && latest.current.backend === current.backend) {
        setDraft(undefined);
        setApplicationOpenFor(undefined);
        setApplicationNotice("Application submitted.");
      }
    } catch (cause) {
      const description = cause instanceof Error ? cause.message : "Could not submit the application.";
      const explanation = `${description} The application may have succeeded; check your applications before retrying.`;
      if (mounted.current && latest.current.accountId === current.accountId && latest.current.backend === current.backend &&
        latest.current.focused && latest.current.selectedId === application.gigId) setApplicationError(explanation);
      else onMutationError(explanation);
    } finally {
      onMarketplaceChanged();
      if (mounted.current && latest.current.accountId === current.accountId && latest.current.backend === current.backend) {
        refreshAfterMutation.current = true;
        setState({ status: "loading", accountId: current.accountId, backend: current.backend });
        setAttempt((value) => value + 1);
      }
    }
  }

  const renderWithNotice = (content: ReactNode) => <View style={styles.container}>
    {content}
    {!!applicationNotice && focused && state.accountId === accountId && state.backend === backend &&
      <Modal transparent statusBarTranslucent onRequestClose={() => setApplicationNotice("")}>
        <Pressable style={styles.noticeBackdrop} onTouchStart={() => setApplicationNotice("")}
          onPress={() => setApplicationNotice("")} accessibilityRole="button"
          accessibilityLabel={`${applicationNotice} Tap anywhere to dismiss.`}>
          <View style={styles.notice}>
            <Text style={themeStyles.success} accessibilityLiveRegion="polite">{applicationNotice}</Text>
          </View>
        </Pressable>
      </Modal>}
  </View>;

  if (!accountId) return renderWithNotice(<ActivityIndicator color={colors.primary} accessibilityLabel="Loading account" />);
  const current = state.accountId === accountId && state.backend === backend;
  if (!current || state.status === "loading") return renderWithNotice(
    <ActivityIndicator color={colors.primary} accessibilityLabel="Loading gigs" />);
  if (state.status === "error") return renderWithNotice(<View style={styles.content}>
    {!!applicationError && <Text style={themeStyles.error} accessibilityLiveRegion="polite">{applicationError}</Text>}
    <Text style={themeStyles.error} accessibilityLiveRegion="polite">{state.message}</Text>
    <Button color={colors.card} title="Retry gigs" onPress={() => setAttempt((value) => value + 1)} />
  </View>);

  const gigs = buildGigs(state.data, accountId);
  const profileName = (id: string | undefined, type: Profile["accountType"]) =>
    state.data.profiles.find((profile) => profile.id === id && profile.accountType === type)?.name;
  const title = (gig: Gig) => gig.event?.title ?? gig.bookings[0]?.eventTitle ??
    gig.applications.find((item) => item.booking)?.booking?.eventTitle ?? "Event details unavailable";
  const venueSummary = (gig: Gig) => {
    const venueId = gig.event?.venueId ?? gig.bookings[0]?.venueId;
    const location = gig.event?.location?.trim();
    if (!venueId) return location || "Venue TBC";
    return [profileName(venueId, "venue") ?? "Venue unavailable", location].filter(Boolean).join(", ");
  };
  const ratingFor = (gig: Gig) => {
    const promoterId = gig.event?.promoterId ?? gig.bookings[0]?.promoterId;
    return promoterId && ratingsState?.accountId === accountId && ratingsState.backend === backend &&
      ratingsState.data === state.data ? ratingsState.ratings[promoterId] : undefined;
  };
  const summaryHint = (gig: Gig) => {
    const startsAt = gig.event?.startsAt ?? gig.bookings[0]?.startsAt;
    const promoterId = gig.event?.promoterId ?? gig.bookings[0]?.promoterId;
    const rating = ratingFor(gig);
    const reputation = rating?.status === "loaded" && rating.reputation.reviewCount > 0 ? rating.reputation : undefined;
    return [
      gig.filters.length ? `Status: ${gig.filters.join(", ")}` : undefined,
      startsAt ? formatDate(startsAt) : "Date unavailable",
      venueSummary(gig),
      profileName(promoterId, "promoter") ?? "Promoter unavailable",
      reputation ? `Promoter reputation ${reputation.average.toFixed(1)} out of 5`
        : rating?.status === "error" ? `Promoter rating unavailable: ${rating.message}` : undefined,
    ].filter(Boolean).join(". ");
  };
  const status = (gig: Gig) => gig.filters.length > 0 && <View style={styles.statusRow}>
    {gig.filters.map((item) => <Text key={item} style={[styles.status,
      { color: statusColors[item] }, item === "Completed" && styles.completedStatus]}>
      {item.toUpperCase()}
    </Text>)}
  </View>;
  const summary = (gig: Gig) => {
    const startsAt = gig.event?.startsAt ?? gig.bookings[0]?.startsAt;
    const promoterId = gig.event?.promoterId ?? gig.bookings[0]?.promoterId;
    const rating = ratingFor(gig);
    const reputation = rating?.status === "loaded" && rating.reputation.reviewCount > 0 ? rating.reputation : undefined;
    const stars = reputation ? Math.max(0, Math.min(5, Math.round(reputation.average))) : 0;
    return <>
      {status(gig)}
      <View style={styles.summaryRow}>
        <Text style={[themeStyles.text, styles.summaryText]} numberOfLines={1}>
          {startsAt ? formatDate(startsAt) : "Date unavailable"}
        </Text>
        <Text style={[themeStyles.text, styles.summaryRightText]} numberOfLines={1}>
          {venueSummary(gig)}
        </Text>
      </View>
      <View style={styles.summaryRow}>
        <Text style={[themeStyles.text, styles.heading, styles.summaryText]} numberOfLines={1}>{title(gig)}</Text>
        <View style={styles.summaryRight}>
          <Text style={[themeStyles.text, styles.summaryRightText]} numberOfLines={1}>
            {profileName(promoterId, "promoter") ?? "Promoter unavailable"}
          </Text>
          {reputation && <Text style={themeStyles.text}
            accessibilityLabel={`Promoter reputation: ${reputation.average.toFixed(1)} out of 5`}>
            {`${"★".repeat(stars)}${"☆".repeat(5 - stars)}`}
          </Text>}
          {rating?.status === "error" && <Text style={[themeStyles.error, styles.summaryRightText]} numberOfLines={1}
            accessibilityLabel={`Promoter rating unavailable: ${rating.message}`}>Rating unavailable</Text>}
        </View>
      </View>
    </>;
  };
  const details = (gig: Gig) => {
    const event = gig.event;
    const availableSlot = event?.status === "open" && gig.applications.length === 0
      ? event.slots.find((slot) => slot.status === "available") : undefined;
    const applicationSlot = event?.slots.find((slot) => gig.applications.some((item) => item.slotId === slot.id));
    const terms = availableSlot?.financialTerms ?? gig.bookings[0]?.financialTerms ??
      applicationSlot?.financialTerms ?? event?.slots[0]?.financialTerms;
    const editingApplication = applicationOpenFor === gig.id && !!availableSlot &&
      draft?.gigId === gig.id && draft.slotId === availableSlot.id;
    return <>
      {!event && <Text pointerEvents="none" style={themeStyles.secondaryText}>Current event details unavailable.</Text>}
      {!!event?.description && <Text pointerEvents="none" style={themeStyles.text}>{event.description}</Text>}
      <View style={styles.termsRow} pointerEvents="box-none">
        <Text pointerEvents="none" style={[themeStyles.text, styles.termsText]}>{terms ? formatSlotFee(terms).replace(/^Fixed fee /, "") : "Terms unavailable"}</Text>
        {event && availableSlot && <Button color={colors.primary} title={editingApplication ? "Submit" : "Apply"}
          style={[styles.applyButton, { width: filterWidth ?? "25%" }]} textStyle={styles.applyLabel}
          accessibilityLabel={`${editingApplication ? "Submit application" : "Apply"} for ${title(gig)}, ${formatSlotTime(availableSlot)}`}
          disabled={applicationBusy}
          onPress={() => {
            if (editingApplication) void submitApplication();
            else {
              setApplicationError("");
              setApplicationNotice("");
              setDraft((current) => current?.gigId === gig.id && current.slotId === availableSlot.id
                ? current : { gigId: gig.id, slotId: availableSlot.id, message: "" });
              setApplicationOpenFor(gig.id);
            }
          }} />}
      </View>
      {editingApplication && <>
        <Text pointerEvents="none" style={themeStyles.text}>Add message (optional)</Text>
        <TextInput underlineColorAndroid="transparent" placeholderTextColor={colors.secondaryText} selectionColor={colors.primary}
          accessibilityLabel="Add message (optional)" value={draft.message} editable={!applicationBusy} multiline
          style={themeStyles.input} onChangeText={(message) => setDraft((current) =>
            current?.gigId === gig.id && current.slotId === availableSlot.id ? { ...current, message } : current)} />
        {applicationBusy && <ActivityIndicator color={colors.primary} accessibilityLabel="Submitting application" />}
      </>}
      <ApplicationsScreen account={account} marketplace={backend.marketplace} eventId={gig.id} embedded
        onMarketplaceChanged={onMarketplaceChanged} onMutationError={onMutationError} onViewBookings={onViewBookings} />
    </>;
  };
  const updates = (items: GigUpdate[]) => <View style={styles.updates}>
    {items.map((update) => <View key={update.key}>
      {update.message && <Text style={themeStyles.secondaryText}>{`You - "${update.message}"`}</Text>}
      {update.at && Number.isFinite(Date.parse(update.at)) && <Text style={themeStyles.secondaryText}>
        {update.message && update.label !== "Applied" ? formatShortDateTime(update.at)
          : `${update.label} at ${formatShortDateTime(update.at)}`}
      </Text>}
    </View>)}
  </View>;

  // Historical gigs may not match any individual status filter.
  const visible = selectedFilters.length === filters.length ? gigs
    : gigs.filter((gig) => selectedFilters.some((filter) => gig.filters.includes(filter)));
  return renderWithNotice(<>
    {!!applicationError && <Text style={themeStyles.error} accessibilityLiveRegion="polite">{applicationError}</Text>}
    <View style={styles.filters} accessibilityLabel="Gig filters"
      onLayout={(event) => setFilterWidth(Math.max(0, (event.nativeEvent.layout.width - 24) / 4 - 8))}>
      {filters.map((item) => <View key={item} style={styles.filterCell}>
        <Button color={selectedFilters.includes(item) ? colors.filter : colors.card}
          title={item} style={styles.filterButton} textStyle={styles.filterLabel} accessibilityState={{ selected: selectedFilters.includes(item) }}
          onPress={() => {
            setSelectedId(undefined);
            setSelectedFilters((previous) => previous.includes(item)
              ? previous.filter((filter) => filter !== item) : [...previous, item]);
          }} />
      </View>)}
      <View style={styles.filterCell}>
        <Button color={colors.card} title="Paid" style={styles.filterButton} textStyle={styles.filterLabel} disabled
          accessibilityState={{ selected: false }} onPress={() => {}} />
      </View>
    </View>
    <ScrollView style={styles.list} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" refreshControl={
      <RefreshControl colors={[colors.primary]} progressBackgroundColor={colors.secondaryBackground}
        refreshing={refreshing} enabled={focused} onRefresh={() => {
          setRefreshing(true);
          setAttempt((value) => value + 1);
        }} />
    }>
      {selectedFilters.length > 0 && visible.length === 0 && <EmptyGigTumbleweed active={focused} />}
      {visible.map((gig) => {
        const expanded = selectedId === gig.id;
        const history = gigUpdates(gig);
        const header = (action?: { showBack: boolean; flip: () => void }) => <Pressable accessibilityRole="button" accessibilityLabel={`Open gig ${title(gig)}`}
          accessibilityHint={action ? `${summaryHint(gig)}. Swipe left or right for ${action.showBack ? "details" : "updates"}, or use accessibility actions.` : summaryHint(gig)}
          accessibilityActions={action ? [action.showBack
            ? { name: "showDetails", label: "Show gig details" }
            : { name: "showUpdates", label: "Show updates" }] : undefined}
          onAccessibilityAction={action ? (event) => {
            if (event.nativeEvent.actionName === (action.showBack ? "showDetails" : "showUpdates")) action.flip();
          } : undefined} accessibilityState={{ expanded }}
          onPress={() => setSelectedId((previous) => previous === gig.id ? undefined : gig.id)} style={styles.summary}>
          {summary(gig)}
        </Pressable>;
        return <View key={gig.id} style={styles.card}>
          <GigCardFaces header={header} expanded={expanded}
            front={expanded ? <View style={styles.details} pointerEvents="box-none">{details(gig)}</View> : null}
            back={expanded ? updates(history) : null} hasUpdates={history.length > 0}
            onClose={() => setSelectedId(undefined)} />
        </View>;
      })}
    </ScrollView>
  </>);
}

const styles = StyleSheet.create({
  container: { flex: 1, minHeight: 0 },
  noticeBackdrop: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, backgroundColor: "rgba(0, 0, 0, 0.65)" },
  notice: { backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1, borderRadius: 8, padding: 20 },
  filters: { flexDirection: "row", flexWrap: "wrap", paddingHorizontal: 12, paddingVertical: 4 },
  filterCell: { width: "25%", padding: 4 },
  filterButton: { width: "100%", paddingHorizontal: 1 },
  filterLabel: { fontSize: 11, alignSelf: "stretch" },
  list: { flex: 1 },
  content: { flexGrow: 1, padding: 24, gap: 12 },
  card: { padding: 16, gap: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, borderRadius: 8 },
  summary: { gap: 4 },
  statusRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  status: { fontWeight: "bold" },
  completedStatus: { backgroundColor: colors.secondaryText, paddingHorizontal: 4, borderRadius: 2 },
  summaryRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  summaryText: { flexShrink: 1 },
  summaryRight: { flexDirection: "row", alignItems: "center", marginLeft: "auto", flexShrink: 1, gap: 4 },
  summaryRightText: { flexShrink: 1, textAlign: "right" },
  details: { gap: 8 },
  heading: { fontSize: 18, fontWeight: "bold" },
  termsRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  termsText: { flex: 1 },
  applyButton: { paddingHorizontal: 1 },
  applyLabel: { fontSize: 14 },
  updates: { gap: 6 },
});

export { BandGigsScreen };
