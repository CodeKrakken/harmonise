import { Button, colors, themeStyles } from "./theme";
import { useIsFocused } from "@react-navigation/native";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { AccountType, LocalAccount, Reputation } from "../shared.types";
import type { createNativeBackend } from "./backend";
import type { ApplicationView, DashboardDestination } from "./routes";

type DashboardBackend = {
  dashboard: Pick<ReturnType<typeof createNativeBackend>["dashboard"], "getReputation">;
};
type ReputationState = { accountId?: string; role?: AccountType; backend?: DashboardBackend } & (
  | { status: "loading" }
  | { status: "loaded"; reputation: Reputation }
  | { status: "error"; message: string }
);
type Props = {
  account: LocalAccount | undefined;
  backend: DashboardBackend;
  refreshVersion?: number;
  onNavigate: (destination: DashboardDestination, view?: ApplicationView) => void;
};

function DashboardScreen({ account, backend, refreshVersion = 0, onNavigate }: Props) {
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<ReputationState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const accountId = account?.id;
  const role = account?.accountType;

  useEffect(() => {
    if (!focused || !accountId || !role) return;
    let active = true;
    setState({ status: "loading", accountId, role, backend });
    void backend.dashboard.getReputation(accountId).then((reputation) => {
      if (active) setState({ status: "loaded", accountId, role, backend, reputation });
    }).catch((cause: unknown) => {
      if (active) setState({
        status: "error", accountId, role, backend,
        message: cause instanceof Error && cause.message ? cause.message : "Could not load reputation.",
      });
    });
    return () => { active = false; };
  }, [focused, accountId, role, backend, attempt, refreshVersion]);

  if (!account || !accountId || !role) {
    return <ActivityIndicator color={colors.primary} accessibilityLabel="Loading account" />;
  }

  const current = state.accountId === accountId && state.role === role && state.backend === backend;
  const reputation = current && state.status === "loaded" ? state.reputation : undefined;
  const stars = reputation?.reviewCount
    ? Math.max(0, Math.min(5, Math.round(reputation.average))) : 0;
  const reputationLabel = reputation
    ? reputation.reviewCount ? `${reputation.average.toFixed(1)} out of 5` : "Not yet reviewed"
    : current && state.status === "error" ? "Reputation unavailable" : "Loading reputation";

  return (
    <View style={styles.dashboard}>
      <View>
        <Pressable accessibilityRole="button" accessibilityLabel={`Reputation: ${reputationLabel}. Open reviews`}
          onPress={() => onNavigate("Reviews")} style={styles.reputationButton}>
          <Text style={[themeStyles.text, styles.stars]}>{`${"★".repeat(stars)}${"☆".repeat(5 - stars)}`}</Text>
          <Text style={themeStyles.text}>{reputationLabel}</Text>
        </Pressable>
        {current && state.status === "error" && (
          <View style={styles.reputationError}>
            <Text style={themeStyles.error} accessibilityLiveRegion="polite">{state.message}</Text>
            <Button color={colors.card} title="Retry reputation" onPress={() => setAttempt((value) => value + 1)} />
          </View>
        )}
      </View>
      <View style={styles.main} testID="dashboard-content" />
      <View style={[styles.navigation, { paddingBottom: Math.max(insets.bottom, 24) }]} accessibilityLabel="Dashboard navigation">
        <View style={styles.navigationButton}>
          <Button color={colors.primary} title="Gigs" onPress={() => onNavigate("Events")} />
        </View>
        <View style={styles.navigationButton}>
          <Button color={colors.primary} title="Applications" onPress={() =>
            role === "venue" ? onNavigate("VenueBookings") : onNavigate("Applications", "applications")} />
        </View>
        {role !== "venue" && <View style={styles.navigationButton}>
          <Button color={colors.primary} title="Invitations" onPress={() => onNavigate("Applications", "invitations")} />
        </View>}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dashboard: { flex: 1, backgroundColor: colors.background },
  reputationButton: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8, paddingHorizontal: 24, paddingVertical: 8 },
  reputationError: { gap: 8, paddingHorizontal: 24 },
  stars: { fontSize: 24 },
  main: { flex: 1, minHeight: 0 },
  navigation: { flexDirection: "row", gap: 8, paddingHorizontal: 16, paddingTop: 8 },
  navigationButton: { flex: 1, minWidth: 0 },
});

export { DashboardScreen };
export type { DashboardBackend };
