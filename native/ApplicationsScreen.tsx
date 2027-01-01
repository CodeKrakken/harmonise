import { Button, colors, themeStyles } from "./theme";
import { useIsFocused } from "@react-navigation/native";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { formatFinancialTerms } from "../shared.functions";
import type { ConfirmedBooking, FinancialTerms, GigApplication, LiveEvent, LocalAccount, PerformanceSlot } from "../shared.types";
import type { createNativeBackend } from "./backend";
import type { ApplicationView } from "./routes";
import { formatDateTime, formatShortDateTime } from "./formatDateTime";
import { formatSlotTime } from "./formatSlotTime";

type Marketplace = Pick<ReturnType<typeof createNativeBackend>["marketplace"],
  "getEvents" | "getApplications" | "inviteToSlot" | "respondToInvitation">;
type LoadState = { accountId?: string; role?: LocalAccount["accountType"] } & (
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "loaded"; events: LiveEvent[]; applications: GigApplication[]; missingDetails: boolean }
);
type Action = "invite" | "accept" | "decline";
type OfferDraft = {
  applicationId: string;
  slotId: string;
  type: FinancialTerms["type"];
  fee: string;
  percentage: string;
  basis?: "gross" | "net";
};

function offerDraft(applicationId: string, slot: PerformanceSlot): OfferDraft {
  const terms = slot.financialTerms;
  const type = terms.type === "percentage_ticket_revenue" || terms.type === "guaranteed_minimum_plus_percentage"
    ? terms.type : "fixed_fee";
  return {
    applicationId, slotId: slot.id, type,
    fee: terms.type === "fixed_fee" ? (terms.amountPence / 100).toFixed(2)
      : terms.type === "guaranteed_minimum_plus_percentage" ? (terms.minimumPence / 100).toFixed(2) : "",
    percentage: terms.type === "percentage_ticket_revenue" || terms.type === "guaranteed_minimum_plus_percentage"
      ? String(terms.percentage) : "",
    basis: terms.type === "percentage_ticket_revenue" || terms.type === "guaranteed_minimum_plus_percentage"
      ? terms.basis : undefined,
  };
}

function parseOffer(draft: OfferDraft): FinancialTerms {
  if (draft.type === "no_guarantee") return { type: "no_guarantee" };
  let amount = 0;
  if (draft.type === "fixed_fee" || draft.type === "guaranteed_minimum_plus_percentage") {
    if (!/^\d+(?:\.\d{1,2})?$/.test(draft.fee.trim())) throw new Error("Enter a valid fee in pounds.");
    amount = Math.round(Number(draft.fee) * 100);
    if (!Number.isSafeInteger(amount) || amount > 2147483647) throw new Error("Fee is too large.");
  }
  if (draft.type === "fixed_fee") return { type: "fixed_fee", amountPence: amount };
  if (!/^\d+(?:\.\d+)?$/.test(draft.percentage.trim())) throw new Error("Enter a valid percentage.");
  const percentage = Number(draft.percentage);
  if (!Number.isFinite(percentage) || percentage > 100) throw new Error("Percentage must be between 0 and 100.");
  if (!draft.basis) throw new Error("Choose gross or net ticket revenue.");
  if (draft.type === "door_split") return { type: "door_split", bandPercentage: percentage, basis: draft.basis };
  return draft.type === "percentage_ticket_revenue"
    ? { type: draft.type, percentage, basis: draft.basis }
    : { type: draft.type, minimumPence: amount, percentage, basis: draft.basis };
}

function applicationCategory(application: GigApplication, event?: LiveEvent): { order: number; label: string } {
  const status = application.status === "cancelled" && event?.status === "cancelled"
    ? application.statusBeforeCancellation : application.status;
  switch (status) {
    case "pending": return { order: 0, label: "Applied" };
    case "invited": return { order: 1, label: "Invited" };
    case "accepted": return { order: 2, label: "Confirmed" };
    case "cancelled": return { order: 3, label: "Cancelled" };
    case "declined": return application.invitedAt
      ? { order: 4, label: "Declined invitation" } : { order: 5, label: "Declined" };
    case undefined: return { order: 3, label: "Status unavailable" };
  }
}

function ApplicationsScreen({ account, marketplace, onMarketplaceChanged, onMutationError, onViewBookings, view = "all", active = true, eventId, header, embedded = false, promoterGigList = false, bookings, eventCancelled = false }: {
  account: LocalAccount | undefined; marketplace: Marketplace;
  onMarketplaceChanged: () => void; onMutationError: (message: string) => void;
  onViewBookings?: () => void;
  view?: ApplicationView;
  active?: boolean;
  eventId?: string;
  header?: ReactNode;
  embedded?: boolean;
  promoterGigList?: boolean;
  bookings?: ConfirmedBooking[];
  eventCancelled?: boolean;
}) {
  const screenFocused = useIsFocused();
  const focused = screenFocused && active;
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const latestState = useRef(state);
  latestState.current = state;
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [expandedApplication, setExpandedApplication] = useState<string>();
  const [offer, setOffer] = useState<OfferDraft>();
  const working = useRef(false);
  const refreshAfterMutation = useRef(false);
  const mounted = useRef(true);
  const accountId = account?.accountType === "band" || account?.accountType === "promoter" ? account.id : undefined;
  const role = account?.accountType;
  useEffect(() => { setExpandedApplication(undefined); setOffer(undefined); }, [accountId, role, eventId, marketplace]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!focused || !accountId || (role !== "band" && role !== "promoter")) return;
    let active = true;
    const releasesMutation = refreshAfterMutation.current;
    setState({ status: "loading", accountId, role });
    void Promise.all([marketplace.getEvents(), marketplace.getApplications()]).then(([events, applications]) => {
      if (!active) return;
      const allowed = role === "band"
        ? applications.filter((item) => item.bandId === accountId)
        : applications.filter((item) => events.some((event) => event.id === item.eventId && event.promoterId === accountId));
      setState({ status: "loaded", accountId, role, events, applications: allowed,
        missingDetails: role === "promoter" && allowed.length !== applications.length });
      if (releasesMutation) { refreshAfterMutation.current = false; working.current = false; }
    }).catch((cause: unknown) => {
      if (active) {
        setState({
          status: "error", accountId, role,
          message: cause instanceof Error ? cause.message : "Could not load applications.",
        });
        if (releasesMutation) { refreshAfterMutation.current = false; working.current = false; }
      }
    });
    return () => { active = false; };
  }, [focused, accountId, role, marketplace, attempt]);

  async function update(application: GigApplication, action: Action, draft?: OfferDraft): Promise<void> {
    const data = latestState.current;
    if (working.current || !accountId || data.accountId !== accountId || data.role !== role || data.status !== "loaded") return;
    const current = data.applications.find((item) => item.id === application.id);
    const event = data.events.find((item) => item.id === application.eventId);
    const slot = event?.slots.find((item) => item.id === (action === "invite" ? draft?.slotId : application.invitation?.slotId));
    const hasOtherInvitation = data.applications.some((item) =>
      !!slot && item.invitation?.slotId === slot.id && item.id !== application.id &&
      (item.status === "invited" || item.status === "accepted"));
    if (!current) return;
    if (action === "invite"
      ? role !== "promoter" || event?.promoterId !== accountId || event.status !== "open" ||
        !draft || draft.applicationId !== current.id || slot?.status !== "available" || current.status !== "pending" || hasOtherInvitation
      : role !== "band" || current.bandId !== accountId || current.status !== "invited" ||
        (action === "accept" && (event?.status !== "open" || slot?.status !== "available" || !current.invitation))) return;
    let terms: FinancialTerms | undefined;
    if (action === "invite" && draft) {
      try { terms = parseOffer(draft); }
      catch (cause) {
        setError(cause instanceof Error ? cause.message : "Check the offer.");
        return;
      }
    }
    working.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    let failure = "";
    try {
      if (action === "invite") {
        if (!slot || !terms) throw new Error("Select a slot and valid terms.");
        await marketplace.inviteToSlot(current.id, slot.id, terms);
        if (mounted.current) setOffer(undefined);
      }
      else await marketplace.respondToInvitation(current.id, action);
      if (mounted.current) setNotice(action === "invite" ? `Invitation sent to ${current.bandName}.`
        : action === "accept" ? "Invitation accepted." : "Invitation declined.");
    } catch (cause) {
      const description = cause instanceof Error ? cause.message : "Could not update the invitation.";
      const explanation = `${description} The change may have succeeded; check applications before retrying.`;
      failure = explanation;
      if (mounted.current) setError(explanation);
    } finally {
      onMarketplaceChanged();
      if (failure && (promoterGigList || !mounted.current || !focusedRef.current)) onMutationError(failure);
      if (mounted.current) {
        refreshAfterMutation.current = true;
        setState({ status: "loading", accountId, role });
        setBusy(false);
        setAttempt((value) => value + 1);
      } else {
        working.current = false;
      }
    }
  }

  if (!account) return <ActivityIndicator color={colors.primary} accessibilityLabel="Loading account" />;
  if (!accountId) return <Text style={themeStyles.text}>Only bands and promoters can view applications.</Text>;
  const current = state.accountId === accountId && state.role === role;
  const promoterApplications = role === "promoter" && view === "applications";
  const visibleApplications = current && state.status === "loaded"
    ? state.applications.filter((application) => {
      const invited = !!application.invitedAt || application.status === "invited";
      return (!eventId || application.eventId === eventId) &&
        (view === "all" || (view === "invitations" ? invited : !invited));
    }) : [];
  const unmatchedBookings = promoterGigList && role === "promoter" && current && state.status !== "loading"
    ? (bookings ?? []).filter((booking) => booking.promoterId === accountId && booking.eventId === eventId &&
      !visibleApplications.some((application) => application.id === booking.applicationId)) : [];
  const rows = [
    ...visibleApplications.map((application) => ({ kind: "application" as const, application,
      order: promoterGigList && state.status === "loaded"
        ? applicationCategory(application, state.events.find((event) => event.id === application.eventId)).order : 0 })),
    ...unmatchedBookings.map((booking) => ({ kind: "booking" as const, booking, order: 2 })),
  ].sort((a, b) => a.order - b.order);
  const invitationEditor = (application: GigApplication, event: LiveEvent) => {
    const available = event.slots.filter((candidate) => candidate.status === "available" &&
      !(state.status === "loaded" && state.applications.some((item) =>
        item.invitation?.slotId === candidate.id && (item.status === "invited" || item.status === "accepted"))));
    if (offer?.applicationId !== application.id) return available.length > 0
      ? <Button color={colors.primary} title={`Invite ${application.bandName}`}
          accessibilityLabel={`Invite ${application.bandName} for ${event.title}`} disabled={busy}
          onPress={() => { setError(""); setOffer(offerDraft(application.id, available[0])); }} />
      : <Text style={themeStyles.secondaryText}>No slots available for an invitation.</Text>;
    const draft = offer;
    return <View style={styles.offer}>
      <Text style={themeStyles.text}>Choose a slot</Text>
      {available.map((candidate) => <Button key={candidate.id} color={colors.card} title={formatSlotTime(candidate)}
        accessibilityLabel={`Choose slot ${formatSlotTime(candidate)}`}
        accessibilityState={{ selected: candidate.id === draft.slotId }} disabled={busy}
        onPress={() => setOffer(offerDraft(application.id, candidate))} />)}
      <Text style={themeStyles.text}>Fee</Text>
      <View style={styles.invitationRow}>
        {([
          ["fixed_fee", "£"], ["percentage_ticket_revenue", "%"], ["guaranteed_minimum_plus_percentage", "£ + %"],
        ] as const).map(([type, label]) => <Button key={type} color={colors.card} title={label}
          accessibilityLabel={`Offer ${label}`} accessibilityState={{ selected: draft.type === type }}
          style={styles.invitationButton} fitText disabled={busy}
          onPress={() => setOffer((current) => current?.applicationId === application.id ? { ...current, type } : current)} />)}
      </View>
      <View style={styles.invitationRow}>
        {([["door_split", "Door split"], ["no_guarantee", "No guarantee"]] as const).map(([type, label]) =>
          <Button key={type} color={colors.card} title={label} accessibilityLabel={`Offer ${label}`}
            accessibilityState={{ selected: draft.type === type }} style={styles.invitationButton} fitText disabled={busy}
            onPress={() => setOffer((current) => current?.applicationId === application.id ? { ...current, type } : current)} />)}
      </View>
      {(draft.type === "fixed_fee" || draft.type === "guaranteed_minimum_plus_percentage") && <TextInput style={themeStyles.input}
        accessibilityLabel="Offer fee (GBP)" placeholder="Fee (GBP)" placeholderTextColor={colors.secondaryText}
        keyboardType="decimal-pad" value={draft.fee} editable={!busy}
        onChangeText={(fee) => setOffer((current) => current?.applicationId === application.id ? { ...current, fee } : current)} />}
      {draft.type !== "fixed_fee" && draft.type !== "no_guarantee" && <>
        <TextInput style={themeStyles.input} accessibilityLabel="Offer percentage" placeholder="Percentage"
          placeholderTextColor={colors.secondaryText} keyboardType="decimal-pad" value={draft.percentage} editable={!busy}
          onChangeText={(percentage) => setOffer((current) => current?.applicationId === application.id ? { ...current, percentage } : current)} />
        <View style={styles.invitationRow}>
          {(["gross", "net"] as const).map((basis) => <Button key={basis} color={colors.card}
            title={basis === "gross" ? "Gross" : "Net"} accessibilityLabel={`Offer ${basis} ticket revenue`}
            accessibilityState={{ selected: draft.basis === basis }} style={styles.invitationButton} disabled={busy}
            onPress={() => setOffer((current) => current?.applicationId === application.id ? { ...current, basis } : current)} />)}
        </View>
      </>}
      <View style={styles.invitationRow}>
        <Button color={colors.primary} title="Send invitation" style={styles.invitationButton} disabled={busy}
          onPress={() => void update(application, "invite", draft)} />
        <Button color={colors.card} title="Cancel invitation" style={styles.invitationButton} disabled={busy}
          onPress={() => setOffer(undefined)} />
      </View>
    </View>;
  };
  const bookingRow = (booking: ConfirmedBooking) => {
    const key = `booking-${booking.id}`;
    const expanded = expandedApplication === key;
    return <View key={key} style={styles.applicationRow} pointerEvents="box-none">
      <Pressable style={styles.detailsBackdrop} accessible={false} testID={`application-row-background-${key}`}
        onPress={() => setExpandedApplication((previous) => previous === key ? undefined : key)} />
      <Pressable accessibilityRole="button" accessibilityLabel={`${booking.bandName}, Confirmed`}
        accessibilityState={{ expanded }} onPress={() => setExpandedApplication((previous) => previous === key ? undefined : key)}>
        <Text style={eventCancelled ? themeStyles.secondaryText : themeStyles.text}>{booking.bandName} - Confirmed</Text>
      </Pressable>
      {expanded && Number.isFinite(Date.parse(booking.confirmedAt)) &&
        <Text pointerEvents="none" style={themeStyles.secondaryText}>Confirmed at {formatShortDateTime(booking.confirmedAt)}</Text>}
    </View>;
  };
  const content = <>
    {header}
    {promoterGigList && <Text pointerEvents="none" style={[themeStyles.text, styles.heading]}>Activity</Text>}
    {view === "all" && !eventId && <Text style={[themeStyles.text, styles.title]}>
      {role === "band" ? "Your applications and invitations" : "Applications to your events"}
    </Text>}
    {!!notice && <Text style={themeStyles.success} accessibilityLiveRegion="polite">{notice}</Text>}
    {!!error && <Text style={themeStyles.error} accessibilityLiveRegion="polite">{error}</Text>}
    {busy && <ActivityIndicator color={colors.primary} accessibilityLabel="Updating invitation" />}
    {(!current || state.status === "loading") && <ActivityIndicator color={colors.primary} accessibilityLabel="Loading applications" />}
    {current && state.status === "error" && <>
      <Text style={themeStyles.error} accessibilityLiveRegion="polite">{state.message}</Text>
      <Button color={colors.card} title="Retry applications" onPress={() => setAttempt((value) => value + 1)} />
      {unmatchedBookings.map(bookingRow)}
    </>}
    {current && state.status === "loaded" && state.missingDetails &&
      <Text style={themeStyles.text}>Some application details are unavailable. Refresh before taking action.</Text>}
    {current && state.status === "loaded" && (rows.length === 0 && !state.missingDetails
      ? !embedded && <Text style={themeStyles.secondaryText}>{view === "invitations" ? "No invitations yet."
        : promoterApplications ? "No new applications" : "No applications yet."}</Text>
      : rows.map((row) => {
        if (row.kind === "booking") return bookingRow(row.booking);
        const application = row.application;
        const event = state.events.find((item) => item.id === application.eventId);
        const slot = event?.slots.find((item) => item.id === application.invitation?.slotId);
        const context = `${event?.title ?? application.booking?.eventTitle ?? "unavailable event"}${slot ? `, ${slot.startTime}` : ""}`;
        if (promoterGigList) {
          if (role !== "promoter" || !eventId || event?.promoterId !== accountId) return null;
          const category = applicationCategory(application, event);
          const expanded = expandedApplication === application.id;
          const booking = bookings?.find((item) => item.applicationId === application.id &&
            item.eventId === eventId && item.promoterId === accountId) ?? application.booking;
          const confirmedAt = booking?.confirmedAt ?? ((application.status === "accepted" ||
            (application.status === "cancelled" && application.statusBeforeCancellation === "accepted"))
            ? application.respondedAt : undefined);
          return <View style={styles.applicationRow} key={application.id} pointerEvents="box-none">
            <Pressable style={styles.detailsBackdrop} accessible={false}
              testID={`application-row-background-${application.id}`} onPress={() => setExpandedApplication((previous) =>
                previous === application.id ? undefined : application.id)} />
            <Pressable accessibilityRole="button"
              accessibilityLabel={`${application.bandName}, ${category.label}${slot ? `, ${formatSlotTime(slot)}` : ""}`}
              accessibilityState={{ expanded }} onPress={() => setExpandedApplication((previous) =>
                previous === application.id ? undefined : application.id)}>
              <Text style={eventCancelled ? themeStyles.secondaryText : themeStyles.text}>{application.bandName} - {category.label}</Text>
            </Pressable>
            {expanded && <View style={styles.applicationDetails} pointerEvents="box-none">
              {!!application.message.trim() && <Text pointerEvents="none" style={themeStyles.secondaryText}>
                {`"${application.message}" `}<Text>{`-\u00a0${application.bandName.trim().replace(/\s+/g, "\u00a0")}`}</Text>
              </Text>}
              {Number.isFinite(Date.parse(application.createdAt)) && <Text pointerEvents="none" style={themeStyles.secondaryText}>
                Applied at {formatShortDateTime(application.createdAt)}
              </Text>}
              {application.invitedAt && Number.isFinite(Date.parse(application.invitedAt)) && <Text pointerEvents="none" style={themeStyles.secondaryText}>
                Invited at {formatShortDateTime(application.invitedAt)}
              </Text>}
              {application.status === "declined" && application.respondedAt &&
                Number.isFinite(Date.parse(application.respondedAt)) && <Text pointerEvents="none" style={themeStyles.secondaryText}>
                  Declined at {formatShortDateTime(application.respondedAt)}
                </Text>}
              {confirmedAt && Number.isFinite(Date.parse(confirmedAt)) && <Text pointerEvents="none" style={themeStyles.secondaryText}>
                Confirmed at {formatShortDateTime(confirmedAt)}
              </Text>}
              {application.invitation && !slot && <Text pointerEvents="none" style={themeStyles.error}>Slot details unavailable.</Text>}
              {application.status === "pending" && event.status === "open" && invitationEditor(application, event)}
            </View>}
          </View>;
        }
        if (embedded && application.status !== "invited") return null;
        return <View style={styles.card} key={application.id}>
          {!embedded && <Text style={[themeStyles.text, styles.heading]}>{event?.title ?? application.booking?.eventTitle ?? "Event details unavailable"}</Text>}
          {!embedded && event && (promoterApplications ? <>
            <Text style={themeStyles.text}>{formatDateTime(event.startsAt)}</Text>
            <Text style={themeStyles.text}>{event.location}</Text>
          </> : <Text style={themeStyles.text}>{formatDateTime(event.startsAt)} - {event.location}</Text>)}
          {!embedded && slot && <Text style={themeStyles.text}>{formatSlotTime(slot)}</Text>}
          {embedded && application.status === "invited" && slot && <Text style={themeStyles.text}>{formatSlotTime(slot)}</Text>}
          {!embedded && (view !== "invitations" || role === "promoter") && <Text style={themeStyles.text}>Band: {application.bandName}</Text>}
          {!embedded && !promoterApplications && <Text style={themeStyles.text}>Application status: {application.status}</Text>}
          {!embedded && application.message !== "" && <Text style={themeStyles.text}>Message: {application.message}</Text>}
          {!embedded && application.invitedAt && <Text style={themeStyles.text}>Invited: {formatDateTime(application.invitedAt)}</Text>}
          {!embedded && application.respondedAt && <Text style={themeStyles.text}>Responded: {formatDateTime(application.respondedAt)}</Text>}
          {!embedded && (application.booking
            ? <Text style={themeStyles.text}>Booking terms: {formatFinancialTerms(application.booking.financialTerms)}</Text>
            : application.invitation && <Text style={themeStyles.text}>Offer: {formatFinancialTerms(application.invitation.offeredTerms)}</Text>)}
          {embedded && application.status === "invited" && application.invitation &&
            <Text style={themeStyles.text}>Offer: {formatFinancialTerms(application.invitation.offeredTerms)}</Text>}
          {!embedded && onViewBookings && application.status === "accepted" && application.booking?.status === "confirmed" &&
            <Button color={colors.card} title="View confirmed bookings"
              accessibilityLabel={`View confirmed bookings for ${context}`} onPress={onViewBookings} />}
          {role === "promoter" && application.status === "pending" && event?.status === "open" &&
            invitationEditor(application, event)}
          {role === "band" && application.status === "invited" && <View style={embedded ? styles.invitationRow : styles.invitationColumn}>
              {event?.status === "open" && slot?.status === "available" && application.invitation &&
                <Button color={colors.primary} title={embedded ? "Accept" : "Accept invitation"}
                style={embedded ? styles.invitationButton : undefined} accessibilityLabel={`Accept invitation for ${context}`} disabled={busy}
                onPress={() => void update(application, "accept")} />
              }
              <Button color={colors.card} title={embedded ? "Decline" : "Decline invitation"}
                style={embedded ? styles.invitationButton : undefined} accessibilityLabel={`Decline invitation for ${context}`} disabled={busy}
                onPress={() => void update(application, "decline")} />
            </View>}
          {(!event || (application.invitation && !slot)) && <Text style={themeStyles.text}>Some event or slot details are unavailable.</Text>}
          {role === "band" && application.status === "invited" && !application.invitation &&
            <Text style={themeStyles.error}>Invitation terms are unavailable. Refresh before accepting.</Text>}
        </View>;
      }))}
  </>;
  return embedded ? <View style={styles.embedded} pointerEvents="box-none">{content}</View>
    : <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content}>{content}</ScrollView>;
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, padding: 24, gap: 12 },
  embedded: { gap: 12 },
  title: { fontSize: 24, fontWeight: "bold" },
  heading: { fontSize: 18, fontWeight: "bold" },
  card: { padding: 16, gap: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, borderRadius: 8 },
  invitationRow: { flexDirection: "row", gap: 8 },
  invitationColumn: { gap: 8 },
  invitationButton: { flex: 1 },
  applicationRow: { gap: 8, paddingVertical: 8, borderBottomWidth: 1, borderColor: colors.border },
  applicationDetails: { gap: 8 },
  offer: { gap: 8 },
  detailsBackdrop: { position: "absolute", top: 0, bottom: 0, left: 0, right: 0 },
});

export { ApplicationsScreen };
