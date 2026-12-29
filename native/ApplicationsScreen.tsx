import { Button, colors, themeStyles } from "./theme";
import { useIsFocused } from "@react-navigation/native";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { formatFinancialTerms } from "../shared.functions";
import type { GigApplication, LiveEvent, LocalAccount } from "../shared.types";
import type { createNativeBackend } from "./backend";
import type { ApplicationView } from "./routes";
import { formatDateTime } from "./formatDateTime";
import { formatSlotTime } from "./formatSlotTime";

type Marketplace = Pick<ReturnType<typeof createNativeBackend>["marketplace"],
  "getEvents" | "getApplications" | "invite" | "respondToInvitation">;
type LoadState = { accountId?: string; role?: LocalAccount["accountType"] } & (
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "loaded"; events: LiveEvent[]; applications: GigApplication[]; missingDetails: boolean }
);
type Action = "invite" | "accept" | "decline";

function applicationCategory(application: GigApplication): { order: number; label: string } {
  switch (application.status) {
    case "pending": return { order: 0, label: "Applied" };
    case "invited": return { order: 1, label: "Invited" };
    case "accepted": return { order: 2, label: "Confirmed" };
    case "cancelled": return { order: 3, label: "Cancelled" };
    case "declined": return application.invitedAt
      ? { order: 4, label: "Declined invitation" } : { order: 5, label: "Declined" };
  }
}

function ApplicationsScreen({ account, marketplace, onMarketplaceChanged, onMutationError, onViewBookings, view = "all", active = true, eventId, header, embedded = false, promoterGigList = false }: {
  account: LocalAccount | undefined; marketplace: Marketplace;
  onMarketplaceChanged: () => void; onMutationError: (message: string) => void;
  onViewBookings?: () => void;
  view?: ApplicationView;
  active?: boolean;
  eventId?: string;
  header?: ReactNode;
  embedded?: boolean;
  promoterGigList?: boolean;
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
  const working = useRef(false);
  const refreshAfterMutation = useRef(false);
  const mounted = useRef(true);
  const accountId = account?.accountType === "band" || account?.accountType === "promoter" ? account.id : undefined;
  const role = account?.accountType;
  useEffect(() => { setExpandedApplication(undefined); }, [accountId, role, eventId, marketplace]);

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

  async function update(application: GigApplication, action: Action): Promise<void> {
    const data = latestState.current;
    if (working.current || !accountId || data.accountId !== accountId || data.role !== role || data.status !== "loaded") return;
    const current = data.applications.find((item) => item.id === application.id);
    const event = data.events.find((item) => item.id === application.eventId);
    const slot = event?.slots.find((item) => item.id === application.slotId);
    const hasOtherInvitation = data.applications.some((item) =>
      item.slotId === application.slotId && item.id !== application.id &&
      (item.status === "invited" || item.status === "accepted"));
    if (!current) return;
    if (action === "invite"
      ? role !== "promoter" || event?.promoterId !== accountId || event.status !== "open" ||
        slot?.status !== "available" || current.status !== "pending" || hasOtherInvitation
      : role !== "band" || current.bandId !== accountId || current.status !== "invited" ||
        (action === "accept" && (event?.status !== "open" || slot?.status !== "available"))) return;
    working.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    let failure = "";
    try {
      if (action === "invite") await marketplace.invite(current.id);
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
  const listedApplications = promoterGigList
    ? [...visibleApplications].sort((a, b) => applicationCategory(a).order - applicationCategory(b).order)
    : visibleApplications;
  const embeddedActionCount = embedded ? visibleApplications.filter((application) =>
    application.status === "invited").length : 0;
  const content = <>
    {header}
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
    </>}
    {current && state.status === "loaded" && state.missingDetails &&
      <Text style={themeStyles.text}>Some application details are unavailable. Refresh before taking action.</Text>}
    {current && state.status === "loaded" && (visibleApplications.length === 0 && !state.missingDetails
      ? !embedded && <Text style={themeStyles.secondaryText}>{view === "invitations" ? "No invitations yet."
        : promoterApplications ? "No new applications" : "No applications yet."}</Text>
      : listedApplications.map((application) => {
        const event = state.events.find((item) => item.id === application.eventId);
        const slot = event?.slots.find((item) => item.id === application.slotId);
        const anotherInvited = state.applications.some((item) =>
          item.slotId === application.slotId && item.id !== application.id &&
          (item.status === "invited" || item.status === "accepted"));
        const context = `${event?.title ?? application.booking?.eventTitle ?? "unavailable event"}${slot ? `, ${slot.startTime}` : ""}`;
        if (promoterGigList) {
          if (role !== "promoter" || !eventId || event?.promoterId !== accountId) return null;
          const category = applicationCategory(application);
          const expanded = expandedApplication === application.id;
          return <View style={styles.applicationRow} key={application.id}>
            <Pressable accessibilityRole="button"
              accessibilityLabel={`${application.bandName}, ${category.label}${slot ? `, ${formatSlotTime(slot)}` : ""}`}
              accessibilityState={{ expanded }} onPress={() => setExpandedApplication((previous) =>
                previous === application.id ? undefined : application.id)}>
              <Text style={themeStyles.text}>{application.bandName} - {category.label}</Text>
            </Pressable>
            {expanded && <View style={styles.applicationDetails}>
              <Text style={themeStyles.secondaryText}>Applied: {formatDateTime(application.createdAt)}</Text>
              {!!application.message.trim() && <Text style={themeStyles.text}>{application.message}</Text>}
              {!slot && <Text style={themeStyles.error}>Slot details unavailable.</Text>}
              {application.status === "pending" && event.status === "open" && slot?.status === "available" &&
                (anotherInvited ? <Text style={themeStyles.secondaryText}>Another invitation is active for this slot.</Text>
                  : <Button color={colors.primary} title={`Invite ${application.bandName}`}
                    accessibilityLabel={`Invite ${application.bandName} for ${context}`} disabled={busy}
                    onPress={() => void update(application, "invite")} />)}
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
          {embedded && embeddedActionCount > 1 && slot && <Text style={themeStyles.text}>{formatSlotTime(slot)}</Text>}
          {!embedded && (view !== "invitations" || role === "promoter") && <Text style={themeStyles.text}>Band: {application.bandName}</Text>}
          {!embedded && !promoterApplications && <Text style={themeStyles.text}>Application status: {application.status}</Text>}
          {!embedded && application.message !== "" && <Text style={themeStyles.text}>Message: {application.message}</Text>}
          {!embedded && application.invitedAt && <Text style={themeStyles.text}>Invited: {formatDateTime(application.invitedAt)}</Text>}
          {!embedded && application.respondedAt && <Text style={themeStyles.text}>Responded: {formatDateTime(application.respondedAt)}</Text>}
          {!embedded && (application.booking
            ? <Text style={themeStyles.text}>Booking terms: {formatFinancialTerms(application.booking.financialTerms)}</Text>
            : !promoterApplications && slot && <Text style={themeStyles.text}>Slot terms: {formatFinancialTerms(slot.financialTerms)}</Text>)}
          {!embedded && onViewBookings && application.status === "accepted" && application.booking?.status === "confirmed" &&
            <Button color={colors.card} title="View confirmed bookings"
              accessibilityLabel={`View confirmed bookings for ${context}`} onPress={onViewBookings} />}
          {role === "promoter" && application.status === "pending" && event?.status === "open" &&
            slot?.status === "available" && (anotherInvited
              ? <Text style={themeStyles.text}>Another invitation is active for this slot.</Text>
              : <Button color={colors.primary} title={`Invite ${application.bandName}`}
                accessibilityLabel={`Invite ${application.bandName} for ${context}`} disabled={busy}
                onPress={() => void update(application, "invite")} />)}
          {role === "band" && application.status === "invited" && <View style={embedded ? styles.invitationRow : styles.invitationColumn}>
              {event?.status === "open" && slot?.status === "available" &&
                <Button color={colors.primary} title={embedded ? "Accept" : "Accept invitation"}
                style={embedded ? styles.invitationButton : undefined} accessibilityLabel={`Accept invitation for ${context}`} disabled={busy}
                onPress={() => void update(application, "accept")} />
              }
              <Button color={colors.card} title={embedded ? "Decline" : "Decline invitation"}
                style={embedded ? styles.invitationButton : undefined} accessibilityLabel={`Decline invitation for ${context}`} disabled={busy}
                onPress={() => void update(application, "decline")} />
            </View>}
          {(!event || !slot) && <Text style={themeStyles.text}>Some event or slot details are unavailable.</Text>}
        </View>;
      }))}
  </>;
  return embedded ? <View style={styles.embedded}>{content}</View>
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
});

export { ApplicationsScreen };
