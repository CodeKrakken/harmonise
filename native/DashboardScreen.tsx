import { Button, colors, dashboardButtonHeight, themeStyles } from "./theme";
import { useIsFocused } from "@react-navigation/native";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { AccountType, LocalAccount, Reputation } from "../shared.types";
import type { createNativeBackend } from "./backend";

type DashboardSection = "gigs" | "applications" | "invitations";
type Selection = {
  accountId: string;
  role: AccountType;
  backend: DashboardBackend;
  section: DashboardSection;
  applicationView: "applications" | "invitations";
  visitedGigs: boolean;
  visitedApplications: boolean;
};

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
  onReviews: () => void;
  renderContent: (section: DashboardSection, active: boolean) => ReactNode;
};

function DashboardScreen({ account, backend, refreshVersion = 0, onReviews, renderContent }: Props) {
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<ReputationState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [selection, setSelection] = useState<Selection>();
  const accountId = account?.id;
  const role = account?.accountType;

  useEffect(() => { setSelection(undefined); }, [accountId, role, backend]);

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
  const stars = reputation ? Math.max(0, Math.min(5, Math.round(reputation.average))) : 0;
  const selected = selection?.accountId === accountId && selection.role === role && selection.backend === backend
    ? selection : undefined;
  const selectionIdentity = { accountId, role, backend };

  function select(section: DashboardSection) {
    setSelection((previous) => {
      const sameAccount = previous && previous.accountId === selectionIdentity.accountId &&
        previous.role === selectionIdentity.role && previous.backend === backend
        ? previous : undefined;
      return {
        ...selectionIdentity, section,
        applicationView: section === "gigs" ? sameAccount?.applicationView ?? "applications" : section,
        visitedGigs: section === "gigs" || !!sameAccount?.visitedGigs,
        visitedApplications: section !== "gigs" || !!sameAccount?.visitedApplications,
      };
    });
  }

  return (
    <View style={styles.dashboard}>
      {reputation && reputation.reviewCount > 0 && (
        <Pressable accessibilityRole="button" accessibilityLabel={`Reputation: ${reputation.average.toFixed(1)} out of 5. Open reviews`}
          onPress={onReviews} style={styles.reputationButton}>
          <Text style={[themeStyles.text, styles.stars]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
            {`${"★".repeat(stars)}${"☆".repeat(5 - stars)}`}
          </Text>
          <Text style={[themeStyles.text, styles.reputationText]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
            {`${reputation.average.toFixed(1)} out of 5`}
          </Text>
        </Pressable>
      )}
      {current && state.status === "error" && (
        <View style={styles.reputationError}>
          <Text style={themeStyles.error} accessibilityLiveRegion="polite">{state.message}</Text>
          <Button color={colors.card} title="Retry reputation" style={themeStyles.dashboardButton} fitText
            onPress={() => setAttempt((value) => value + 1)} />
        </View>
      )}
      <View style={styles.main} testID="dashboard-content">
        {role !== "venue" ? renderContent("gigs", true) : <>
        {selected?.visitedGigs && <View style={[styles.pane, selected.section !== "gigs" && styles.hidden]}
          accessibilityElementsHidden={selected.section !== "gigs"} importantForAccessibility={selected.section !== "gigs" ? "no-hide-descendants" : "auto"}>
          {renderContent("gigs", selected.section === "gigs")}
        </View>}
        {selected?.visitedApplications && <View style={[styles.pane, selected.section === "gigs" && styles.hidden]}
          accessibilityElementsHidden={selected.section === "gigs"} importantForAccessibility={selected.section === "gigs" ? "no-hide-descendants" : "auto"}>
          {renderContent(selected.applicationView, selected.section !== "gigs")}
        </View>}
        </>}
      </View>
      {role === "venue" && <View style={[styles.navigation, { paddingBottom: Math.max(insets.bottom, 24) }]} accessibilityLabel="Dashboard navigation">
        <View style={styles.navigationButton}>
          <Button color={colors.primary} title="Gigs" style={themeStyles.dashboardButton} fitText
            accessibilityState={{ selected: selected?.section === "gigs" }} onPress={() => select("gigs")} />
        </View>
        <View style={styles.navigationButton}>
          <Button color={colors.primary} title="Applications" style={themeStyles.dashboardButton} fitText
            accessibilityState={{ selected: selected?.section === "applications" }} onPress={() => select("applications")} />
        </View>
        {role !== "venue" && <View style={styles.navigationButton}>
          <Button color={colors.primary} title="Invitations" style={themeStyles.dashboardButton} fitText
            accessibilityState={{ selected: selected?.section === "invitations" }} onPress={() => select("invitations")} />
        </View>}
      </View>}
    </View>
  );
}

const styles = StyleSheet.create({
  dashboard: { flex: 1, backgroundColor: colors.background },
  reputationButton: { height: dashboardButtonHeight, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 24 },
  reputationError: { gap: 8, paddingHorizontal: 24 },
  stars: { fontSize: 24, flexShrink: 1 },
  reputationText: { flexShrink: 1 },
  main: { flex: 1, minHeight: 0 },
  pane: { flex: 1, minHeight: 0 },
  hidden: { display: "none" },
  navigation: { flexDirection: "row", gap: 8, paddingHorizontal: 16, paddingTop: 8 },
  navigationButton: { flex: 1, minWidth: 0 },
});

export { DashboardScreen };
export type { DashboardBackend, DashboardSection };
