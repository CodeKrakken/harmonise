import { useIsFocused } from "@react-navigation/native";
import { useEffect, useState } from "react";
import { ActivityIndicator, Button, ScrollView, StyleSheet, Text, View } from "react-native";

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

function EventsScreen({ account, backend, onManageEvents, onApplications, onApply, onTicketing, refreshVersion = 0 }: {
  account: LocalAccount | undefined;
  backend: EventsBackend;
  onManageEvents?: () => void;
  onApplications?: () => void;
  onApply?: (eventId: string, slotId: string) => void;
  onTicketing?: (eventId: string) => void;
  refreshVersion?: number;
}) {
  const focused = useIsFocused();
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
    <ScrollView contentContainerStyle={styles.content}>
      <Text style={styles.title}>Events</Text>
      {account?.accountType === "promoter" && onManageEvents &&
        <Button title="Manage your events" onPress={onManageEvents} />}
      {(account?.accountType === "band" || account?.accountType === "promoter") && onApplications &&
        <Button title="Applications and invitations" onPress={onApplications} />}
      <Button title="Refresh events" disabled={!account} onPress={() => setAttempt((value) => value + 1)} />
      {(!current || state.status === "loading") && <ActivityIndicator accessibilityLabel="Loading events" />}
      {current && state.status === "error" && (
        <View style={styles.section}>
          <Text accessibilityLiveRegion="polite">{state.message}</Text>
          <Button title="Retry" onPress={() => setAttempt((value) => value + 1)} />
        </View>
      )}
      {current && state.status === "loaded" && (
        state.events.length === 0
          ? <Text>No available events.</Text>
          : state.events.map((event) => {
            const promoter = state.profiles.find((profile) =>
              profile.id === event.promoterId && profile.accountType === "promoter");
            return (
              <View key={event.id} style={styles.card}>
                <Text style={styles.heading}>{event.title}</Text>
                <Text>{formatLondonEventTime(event.startsAt)}</Text>
                <Text>Location: {event.location}</Text>
                <Text>Promoter: {promoter?.name || "Promoter profile unavailable"}</Text>
                {onTicketing && <Button title={`View tickets for ${event.title}`}
                  onPress={() => onTicketing(event.id)} />}
                <Text style={styles.heading}>Available slots</Text>
                {event.slots.filter((slot) => slot.status === "available").map((slot) => (
                  <View key={slot.id} style={styles.section}>
                    <Text>{slot.title} - {slot.genre}</Text>
                    <Text>{slot.startTime} - {slot.durationMinutes} minutes</Text>
                    <Text>{formatFinancialTerms(slot.financialTerms)}</Text>
                    {account?.accountType === "band" && onApply &&
                      <Button title={`Apply for ${slot.title}`} onPress={() => onApply(event.id, slot.id)} />}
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
  content: { padding: 24, gap: 12 },
  title: { fontSize: 24, fontWeight: "bold" },
  heading: { fontSize: 18, fontWeight: "bold" },
  card: { padding: 16, gap: 8, borderWidth: 1, borderColor: "#cccccc", borderRadius: 8 },
  section: { gap: 4 },
});

export { EventsScreen };
