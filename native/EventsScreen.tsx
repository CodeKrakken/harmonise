import { Button, colors, themeStyles } from "./theme";
import { useIsFocused } from "@react-navigation/native";
import { useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from "react-native";

import { filterAvailableEvents, formatFinancialTerms, formatLondonEventTime } from "../shared.functions";
import type { LiveEvent, LocalAccount, Profile } from "../shared.types";
import type { createNativeBackend } from "./backend";

type NativeBackend = ReturnType<typeof createNativeBackend>;
type EventsBackend = Pick<NativeBackend, "getAllProfiles"> & {
  marketplace: Pick<NativeBackend["marketplace"], "getEvents">;
};
type EventsState = { accountId: string | undefined } & (
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "loaded"; events: LiveEvent[]; profiles: Profile[] }
);

function EventsScreen({ account, backend, onManageEvents, onApplications, onApply, onTicketing, refreshVersion = 0, active = true }: {
  account: LocalAccount | undefined;
  backend: EventsBackend;
  onManageEvents?: () => void;
  onApplications?: () => void;
  onApply?: (eventId: string, slotId: string) => void;
  onTicketing?: (eventId: string) => void;
  refreshVersion?: number;
  active?: boolean;
}) {
  const screenFocused = useIsFocused();
  const focused = screenFocused && active;
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<EventsState>({ status: "loading", accountId: undefined });

  useEffect(() => {
    const accountId = account?.id;
    if (!focused || !accountId) return;
    let active = true;
    setState({ status: "loading", accountId });
    void (async () => {
      try {
        const events = filterAvailableEvents(await backend.marketplace.getEvents(), {});
        if (!active) return;
        const profiles = events.length ? await backend.getAllProfiles() : [];
        if (active) setState({ status: "loaded", accountId, events, profiles });
      } catch (error) {
        if (active) {
          setState({
            status: "error",
            accountId,
            message: error instanceof Error ? error.message : "Could not load events.",
          });
        }
      }
    })();
    return () => { active = false; };
  }, [account?.id, backend, focused, attempt, refreshVersion]);

  const current = account && state.accountId === account.id;
  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content}>
      <Text style={[themeStyles.text, styles.title]}>Events</Text>
      {account?.accountType === "promoter" && onManageEvents &&
        <Button color={colors.card} title="Manage your events" onPress={onManageEvents} />}
      {(account?.accountType === "band" || account?.accountType === "promoter") && onApplications &&
        <Button color={colors.card} title="Applications and invitations" onPress={onApplications} />}
      <Button color={colors.card} title="Refresh events" disabled={!account} onPress={() => setAttempt((value) => value + 1)} />
      {(!current || state.status === "loading") && <ActivityIndicator color={colors.primary} accessibilityLabel="Loading events" />}
      {current && state.status === "error" && (
        <View style={styles.section}>
          <Text style={themeStyles.error} accessibilityLiveRegion="polite">{state.message}</Text>
          <Button color={colors.card} title="Retry" onPress={() => setAttempt((value) => value + 1)} />
        </View>
      )}
      {current && state.status === "loaded" && (
        state.events.length === 0
          ? <Text style={themeStyles.secondaryText}>No available events.</Text>
          : state.events.map((event) => {
            const promoter = state.profiles.find((profile) =>
              profile.id === event.promoterId && profile.accountType === "promoter");
            return (
              <View key={event.id} style={styles.card}>
                <Text style={[themeStyles.text, styles.heading]}>{event.title}</Text>
                <Text style={themeStyles.text}>{formatLondonEventTime(event.startsAt)}</Text>
                <Text style={themeStyles.text}>Location: {event.location}</Text>
                <Text style={themeStyles.text}>Promoter: {promoter?.name || "Promoter profile unavailable"}</Text>
                {onTicketing && <Button color={colors.card} title={`View tickets for ${event.title}`}
                  onPress={() => onTicketing(event.id)} />}
                <Text style={[themeStyles.text, styles.heading]}>Available slots</Text>
                {event.slots.filter((slot) => slot.status === "available").map((slot) => (
                  <View key={slot.id} style={styles.section}>
                    <Text style={themeStyles.text}>{slot.title} - {slot.genre}</Text>
                    <Text style={themeStyles.text}>{slot.startTime} - {slot.durationMinutes} minutes</Text>
                    <Text style={themeStyles.text}>{formatFinancialTerms(slot.financialTerms)}</Text>
                    {account?.accountType === "band" && onApply &&
                      <Button color={colors.primary} title={`Apply for ${slot.title}`} onPress={() => onApply(event.id, slot.id)} />}
                  </View>
                ))}
              </View>
            );
          })
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, padding: 24, gap: 12 },
  title: { fontSize: 24, fontWeight: "bold" },
  heading: { fontSize: 18, fontWeight: "bold" },
  card: { padding: 16, gap: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, borderRadius: 8 },
  section: { gap: 4 },
});

export { EventsScreen };
