import { Button, colors, themeStyles } from "./theme";
import { useIsFocused } from "@react-navigation/native";
import { useEffect, useState } from "react";
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";

import { formatFinancialTerms } from "../shared.functions";
import { formatDateTime } from "./formatDateTime";
import { formatSlotTime } from "./formatSlotTime";
import type { ConfirmedBooking, LiveEvent, LocalAccount, Profile } from "../shared.types";
import type { createNativeBackend } from "./backend";

type NativeBackend = ReturnType<typeof createNativeBackend>;
type BookingsBackend = Pick<NativeBackend, "getProfileById"> & {
  marketplace: Pick<NativeBackend["marketplace"], "getConfirmedBookings" | "getEvents">;
};
type BookingRole = "band" | "promoter";
type BookingsState = { accountId?: string; role?: BookingRole; eventId?: string } & (
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "loaded"; bookings: ConfirmedBooking[]; events: LiveEvent[]; profiles: Profile[] }
);

function BookingsScreen({ account, backend, refreshVersion = 0, eventId }: {
  account: LocalAccount | undefined; backend: BookingsBackend; refreshVersion?: number; eventId?: string;
}) {
  const focused = useIsFocused();
  const role = account?.accountType === "band" || account?.accountType === "promoter"
    ? account.accountType : undefined;
  const accountId = role ? account?.id : undefined;
  const [state, setState] = useState<BookingsState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (!focused || !accountId || !role) return;
    let active = true;
    setState({ status: "loading", accountId, role, eventId });
    void (async () => {
      try {
        const received = await backend.marketplace.getConfirmedBookings();
        if (!active) return;
        const bookings = received.filter((booking) => booking.status === "confirmed" &&
          (!eventId || booking.eventId === eventId) &&
          (role === "band" ? booking.bandId === accountId : booking.promoterId === accountId));
        const counterpartIds = [...new Set(bookings.map((booking) =>
          role === "band" ? booking.promoterId : booking.bandId))];
        const [events, profiles] = bookings.length
          ? await Promise.all([
            backend.marketplace.getEvents(),
            Promise.all(counterpartIds.map((id) => backend.getProfileById(id))),
          ])
          : [[], []];
        if (active) setState({
          status: "loaded", accountId, role, eventId, bookings, events,
          profiles: profiles.filter((profile): profile is Profile => profile !== undefined),
        });
      } catch (cause) {
        if (active) setState({
          status: "error", accountId, role, eventId,
          message: cause instanceof Error ? cause.message : "Could not load bookings.",
        });
      } finally {
        if (active) setRefreshing(false);
      }
    })();
    return () => { active = false; };
  }, [focused, accountId, role, backend, attempt, refreshVersion, eventId]);

  if (!account) return <ActivityIndicator color={colors.primary} accessibilityLabel="Loading account" />;
  if (!role || !accountId) return <Text style={themeStyles.text}>Only bands and promoters can view confirmed bookings.</Text>;
  const current = state.accountId === accountId && state.role === role && state.eventId === eventId;
  return <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content} refreshControl={
    <RefreshControl colors={[colors.primary]} progressBackgroundColor={colors.secondaryBackground} enabled={focused} refreshing={refreshing} onRefresh={() => {
      setRefreshing(true);
      setAttempt((value) => value + 1);
    }} />
  }>
    <Text style={[themeStyles.text, styles.title]}>Confirmed bookings</Text>
    {(!current || state.status === "loading") && <ActivityIndicator color={colors.primary} accessibilityLabel="Loading bookings" />}
    {current && state.status === "error" && <View style={styles.section}>
      <Text style={themeStyles.error} accessibilityLiveRegion="polite">{state.message}</Text>
      <Button color={colors.card} title="Retry bookings" onPress={() => setAttempt((value) => value + 1)} />
    </View>}
    {current && state.status === "loaded" && (state.bookings.length === 0
      ? <Text style={themeStyles.secondaryText}>No confirmed bookings.</Text>
      : state.bookings.map((booking) => {
        const event = state.events.find((item) => item.id === booking.eventId && item.promoterId === booking.promoterId);
        const slot = event?.slots.find((item) => item.id === booking.slotId);
        const counterpartId = role === "band" ? booking.promoterId : booking.bandId;
        const counterpartType = role === "band" ? "promoter" : "band";
        const profile = state.profiles.find((item) => item.id === counterpartId && item.accountType === counterpartType);
        return <View style={styles.card} key={booking.id}>
          <Text style={[themeStyles.text, styles.heading]}>{booking.eventTitle}</Text>
          <Text style={themeStyles.text}>Event date: {formatDateTime(booking.startsAt)}</Text>
          <Text style={themeStyles.text}>Booking status: {booking.status}</Text>
          <Text style={themeStyles.text}>Agreed terms: {formatFinancialTerms(booking.financialTerms)}</Text>
          {event ? <Text style={themeStyles.text}>Current event location: {event.location}</Text>
            : <Text style={themeStyles.text}>Current event details unavailable.</Text>}
          {slot ? <Text style={themeStyles.text}>Current slot: {formatSlotTime(slot)}</Text>
            : event && <Text style={themeStyles.text}>Current slot details unavailable.</Text>}
          {role === "band"
            ? <Text style={themeStyles.text}>Promoter: {profile?.name || "Promoter profile unavailable"}</Text>
            : <Text style={themeStyles.text}>Band: {booking.bandName}</Text>}
          {profile ? <>
            {role === "promoter" && <Text style={themeStyles.text}>Current band profile: {profile.name}</Text>}
            {!!profile.location && <Text style={themeStyles.text}>Profile location: {profile.location}</Text>}
            {!!profile.genre && <Text style={themeStyles.text}>Profile genre: {profile.genre}</Text>}
            {!!profile.description && <Text style={themeStyles.text}>Profile description: {profile.description}</Text>}
          </> : role === "promoter" && <Text style={themeStyles.text}>Band profile unavailable.</Text>}
        </View>;
      }))}
  </ScrollView>;
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, padding: 24, gap: 12 },
  title: { fontSize: 24, fontWeight: "bold" },
  heading: { fontSize: 18, fontWeight: "bold" },
  section: { gap: 12 },
  card: { padding: 16, gap: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, borderRadius: 8 },
});

export { BookingsScreen };
