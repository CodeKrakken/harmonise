import { Button, colors, themeStyles } from "./theme";
import { useIsFocused } from "@react-navigation/native";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, TextInput } from "react-native";

import type { GigApplication, LiveEvent, LocalAccount } from "../shared.types";
import type { createNativeBackend } from "./backend";
import { formatDateTime } from "./formatDateTime";
import { formatSlotFee } from "./formatSlotFee";
import { formatSlotTime } from "./formatSlotTime";

type Marketplace = Pick<ReturnType<typeof createNativeBackend>["marketplace"], "getEvents" | "getApplications" | "apply">;
type LoadState = { accountId?: string } & (
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "loaded"; event?: LiveEvent; applications: GigApplication[] }
);

function ApplyScreen({ account, marketplace, eventId, slotId, onMarketplaceChanged, onMutationError, onCancel }: {
  account: LocalAccount | undefined; marketplace: Marketplace; eventId: string; slotId: string;
  onMarketplaceChanged: () => void; onMutationError: (message: string) => void; onCancel: () => void;
}) {
  const focused = useIsFocused();
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const latestState = useRef(state);
  latestState.current = state;
  const [attempt, setAttempt] = useState(0);
  const [message, setMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const refreshAfterMutation = useRef(false);
  const mounted = useRef(true);
  const bandId = account?.accountType === "band" ? account.id : undefined;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!focused || !bandId) return;
    let active = true;
    const releasesMutation = refreshAfterMutation.current;
    setState({ status: "loading", accountId: bandId });
    void Promise.all([marketplace.getEvents(), marketplace.getApplications()]).then(([events, applications]) => {
      if (active) {
        setState({
          status: "loaded", accountId: bandId,
          event: events.find((item) => item.id === eventId),
          applications: applications.filter((item) => item.bandId === bandId),
        });
        if (releasesMutation) { refreshAfterMutation.current = false; working.current = false; }
      }
    }).catch((cause: unknown) => {
      if (active) {
        setState({
          status: "error", accountId: bandId,
          message: cause instanceof Error ? cause.message : "Could not load the slot.",
        });
        if (releasesMutation) { refreshAfterMutation.current = false; working.current = false; }
      }
    });
    return () => { active = false; };
  }, [focused, bandId, marketplace, eventId, attempt]);

  async function submit(): Promise<void> {
    const current = latestState.current;
    if (working.current || !bandId || current.accountId !== bandId || current.status !== "loaded") return;
    const event = current.event;
    const slot = event?.slots.find((item) => item.id === slotId);
    if (!event || event.status !== "open" || !slot || slot.status !== "available" ||
        current.applications.some((item) => item.eventId === eventId)) return;
    working.current = true;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      await marketplace.apply(crypto.randomUUID(), slotId, message.trim());
      if (mounted.current) {
        setNotice("Application submitted.");
        setMessage("");
      }
    } catch (cause) {
      const description = cause instanceof Error ? cause.message : "Could not submit the application.";
      const explanation = `${description} The application may have succeeded; check your applications before retrying.`;
      if (mounted.current) setError(explanation);
      if (!mounted.current || !focusedRef.current) onMutationError(explanation);
    } finally {
      onMarketplaceChanged();
      if (mounted.current) {
        refreshAfterMutation.current = true;
        setState({ status: "loading", accountId: bandId });
        setBusy(false);
        setAttempt((value) => value + 1);
      } else {
        working.current = false;
      }
    }
  }

  const current = state.accountId === bandId;
  const event = current && state.status === "loaded" ? state.event : undefined;
  const slot = event?.slots.find((item) => item.id === slotId);
  const existing = current && state.status === "loaded"
    ? state.applications.find((item) => item.eventId === eventId) : undefined;
  return <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content}>
    {!account ? <ActivityIndicator color={colors.primary} accessibilityLabel="Loading account" />
      : !bandId ? <Text style={themeStyles.text}>Only bands can apply for slots.</Text>
        : <>
          {!!notice && <Text style={themeStyles.success} accessibilityLiveRegion="polite">{notice}</Text>}
          {!!error && <Text style={themeStyles.error} accessibilityLiveRegion="polite">{error}</Text>}
          {(!current || state.status === "loading") && <ActivityIndicator color={colors.primary} accessibilityLabel="Loading slot" />}
          {current && state.status === "error" && <>
            <Text style={themeStyles.error} accessibilityLiveRegion="polite">{state.message}</Text>
            <Button color={colors.card} title="Retry loading slot" onPress={() => setAttempt((value) => value + 1)} />
          </>}
          {current && state.status === "loaded" && (!event || !slot
            ? <Text style={themeStyles.text}>Event or slot details are unavailable.</Text>
            : <>
              <Text style={[themeStyles.text, styles.heading]}>{event.title}</Text>
              <Text style={themeStyles.text}>{formatDateTime(event.startsAt)}</Text>
              <Text style={themeStyles.text}>{event.location}</Text>
              <Text style={themeStyles.text}>{formatSlotTime(slot)}</Text>
              <Text style={themeStyles.text}>{formatSlotFee(slot.financialTerms)}</Text>
              {existing
                ? <Text style={themeStyles.text}>Already applied. Application status: {existing.status}</Text>
                : event.status !== "open" || slot.status !== "available"
                  ? <Text style={themeStyles.text}>This slot is no longer available.</Text>
                  : <>
                    <Text style={themeStyles.text}>Application message (optional)</Text>
                    <TextInput underlineColorAndroid="transparent" placeholderTextColor={colors.secondaryText} selectionColor={colors.primary} accessibilityLabel="Application message" value={message} onChangeText={setMessage}
                      editable={!busy} multiline style={[themeStyles.input, styles.input]} />
                    {busy && <ActivityIndicator color={colors.primary} accessibilityLabel="Submitting application" />}
                    <Button color={colors.primary} title="Submit" disabled={busy} onPress={() => void submit()} />
                  </>}
            </>)}
        </>}
    <Button color={colors.card} title="Cancel" onPress={onCancel} />
  </ScrollView>;
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, padding: 24, gap: 12 },
  heading: { fontSize: 18, fontWeight: "bold" },
  input: { borderWidth: 1, borderColor: colors.secondaryText, padding: 8, borderRadius: 4 },
});

export { ApplyScreen };
