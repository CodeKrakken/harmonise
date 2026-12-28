import { Button, colors, themeStyles } from "./theme";
import { useIsFocused } from "@react-navigation/native";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { filterAvailableEvents } from "../shared.functions";
import type { LiveEvent, LocalAccount, Profile } from "../shared.types";
import type { createNativeBackend } from "./backend";
import { formatDateTime } from "./formatDateTime";
import { formatSlotFee } from "./formatSlotFee";
import { formatSlotEndTime, formatSlotTime } from "./formatSlotTime";

type NativeBackend = ReturnType<typeof createNativeBackend>;
type EventsBackend = Pick<NativeBackend, "getAllProfiles"> & {
  marketplace: Pick<NativeBackend["marketplace"], "getEvents">;
};
type EventsState = { accountId: string | undefined } & (
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "loaded"; events: LiveEvent[]; profiles: Profile[] }
);

function EventsScreen({ account, backend, onManageEvents, onApply, refreshVersion = 0, active = true }: {
  account: LocalAccount | undefined;
  backend: EventsBackend;
  onManageEvents?: () => void;
  onApply?: (eventId: string, slotId: string) => void;
  refreshVersion?: number;
  active?: boolean;
}) {
  const screenFocused = useIsFocused();
  const focused = screenFocused && active;
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<EventsState>({ status: "loading", accountId: undefined });
  const [selectedSlots, setSelectedSlots] = useState<Record<string, string>>({});

  useEffect(() => { setSelectedSlots({}); }, [account?.id, account?.accountType]);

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
      {account?.accountType === "promoter" && onManageEvents &&
        <Button color={colors.card} title="Manage your events" onPress={onManageEvents} />}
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
            const slots = event.slots.filter((slot) => slot.status === "available");
            const selected = slots.find((slot) => slot.id === selectedSlots[event.id]) ?? slots[0];
            return (
              <View key={event.id} style={styles.card}>
                <Text style={[themeStyles.text, styles.heading, styles.gigTitle]}>{event.title}</Text>
                <Text style={[themeStyles.text, styles.centred]}>{formatDateTime(event.startsAt)}</Text>
                <Text style={[themeStyles.text, styles.centred]}>{event.location}</Text>
                <Text style={[themeStyles.text, styles.centred]}>Promoter: {promoter?.name || "Promoter profile unavailable"}</Text>
                <View style={styles.slots}>
                  {slots.map((slot) => {
                    const details = <>
                      <Text style={[themeStyles.text, styles.centred]}>{slot.startTime}</Text>
                      <Text style={[themeStyles.text, styles.centred]}>- {formatSlotEndTime(slot)}</Text>
                      <Text style={[themeStyles.text, styles.centred]}>
                        {formatSlotFee(slot.financialTerms)}
                      </Text>
                    </>;
                    return <View key={slot.id} style={styles.slotColumn}>
                      {slots.length === 1
                        ? <View style={styles.slot}>{details}</View>
                        : <Pressable accessibilityRole="radio"
                            accessibilityLabel={`${formatSlotTime(slot)}, ${formatSlotFee(slot.financialTerms)}`}
                            accessibilityState={{ selected: selected?.id === slot.id }}
                            style={[styles.slot, selected?.id === slot.id && styles.selectedSlot]}
                            onPress={() => setSelectedSlots((previous) => ({ ...previous, [event.id]: slot.id }))}>
                            {details}
                          </Pressable>}
                    </View>;
                  })}
                </View>
                {account?.accountType === "band" && onApply && selected &&
                  <Button color={colors.primary} title="Apply" onPress={() => onApply(event.id, selected.id)} />}
              </View>
            );
          })
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, padding: 24, gap: 12 },
  heading: { fontSize: 18, fontWeight: "bold" },
  gigTitle: { textAlign: "center" },
  centred: { textAlign: "center" },
  card: { padding: 16, gap: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, borderRadius: 8 },
  section: { gap: 4 },
  slots: { flexDirection: "row", flexWrap: "wrap" },
  slotColumn: { width: "33.333333%", padding: 2 },
  slot: { minHeight: 48, paddingHorizontal: 4, paddingVertical: 6,
    gap: 2, alignItems: "center", justifyContent: "center",
    borderWidth: 1, borderColor: colors.border, borderRadius: 4, backgroundColor: colors.secondaryBackground },
  selectedSlot: { borderColor: colors.primary, borderWidth: 2 },
});

export { EventsScreen };
