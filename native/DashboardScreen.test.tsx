import React, { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { LocalAccount, Reputation } from "../shared.types";
import { DashboardScreen, type DashboardSection } from "./DashboardScreen";
import { dashboardButtonHeight, themeStyles } from "./theme";

const navigation = vi.hoisted(() => ({ focused: true }));
vi.mock("@react-navigation/native", () => ({ useIsFocused: () => navigation.focused }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 20, left: 0, right: 0 }),
}));
vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ActivityIndicator: "ActivityIndicator",
  Text: "Text",
  View: "View",
  StyleSheet: { create: (styles: object) => styles },
}));

const band: LocalAccount = { id: "band-1", username: "Band", email: "band@example.test", accountType: "band" };
const promoter: LocalAccount = { id: "promoter-1", username: "Promoter", email: "promoter@example.test", accountType: "promoter" };
const venue: LocalAccount = { id: "venue-1", username: "Venue", email: "venue@example.test", accountType: "venue" };
const backend = {
  dashboard: {
    getReputation: vi.fn<(id: string) => Promise<Reputation>>(),
    getReviews: vi.fn(),
    getEventHistory: vi.fn(),
    getTicketInventory: vi.fn(),
  },
  marketplace: {
    getEvents: vi.fn(),
    getApplications: vi.fn(),
    getBookingHistory: vi.fn(),
    getVenueRequests: vi.fn(),
    getVenueAvailability: vi.fn(),
  },
};
const onReviews = vi.fn();
const renderContent = (section: DashboardSection, active: boolean) =>
  React.createElement("Text", { testID: `content-${section}`, active }, section);
let renderer: ReactTestRenderer | undefined;

beforeAll(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); });
beforeEach(() => {
  vi.resetAllMocks();
  navigation.focused = true;
  backend.dashboard.getReputation.mockResolvedValue({ average: 4.7, reviewCount: 1 });
});
afterEach(async () => {
  if (renderer) await act(async () => { renderer?.unmount(); });
  renderer = undefined;
});

async function renderDashboard(account: LocalAccount | undefined, refreshVersion = 0): Promise<void> {
  await act(async () => {
    renderer = create(<DashboardScreen account={account} backend={backend}
      refreshVersion={refreshVersion} onReviews={onReviews} renderContent={renderContent} />);
  });
}

async function press(title: string): Promise<void> {
  await act(async () => { renderer?.root.findByProps({ title }).props.onPress(); });
}

describe("native role dashboards", () => {
  it.each([promoter, venue])("switches content in place for $accountType", async (account) => {
    await renderDashboard(account);
    const main = renderer?.root.findByProps({ testID: "dashboard-content" });
    const navigationRow = renderer?.root.findByProps({ accessibilityLabel: "Dashboard navigation" });
    const reputation = renderer?.root.findByProps({ accessibilityLabel: "Reputation: 4.7 out of 5. Open reviews" });
    expect(main?.children).toHaveLength(0);
    expect(main?.props.style).toMatchObject({ flex: 1, minHeight: 0 });
    expect(navigationRow?.parent).toBe(main?.parent);
    expect(navigationRow?.props.style).toContainEqual({ paddingBottom: 24 });
    expect(reputation?.props.accessibilityRole).toBe("button");
    expect(reputation?.findAllByType("Text")[0].children).toContain("★★★★★");
    expect(backend.dashboard.getReputation).toHaveBeenCalledWith(account.id);
    for (const request of [...Object.values(backend.marketplace),
      backend.dashboard.getReviews, backend.dashboard.getEventHistory, backend.dashboard.getTicketInventory]) {
      expect(request).not.toHaveBeenCalled();
    }

    await act(async () => { reputation?.props.onPress(); });
    expect(onReviews).toHaveBeenCalledOnce();
    await press("Gigs");
    expect(main?.findByProps({ testID: "content-gigs" }).props.active).toBe(true);
    await press("Applications");
    expect(main?.findByProps({ testID: "content-gigs" }).props.active).toBe(false);
    expect(main?.findByProps({ testID: "content-applications" }).props.active).toBe(true);
    expect(main?.findByProps({ testID: "content-gigs" }).parent?.props.style).toContainEqual({ display: "none" });
    if (account.accountType === "venue") {
      expect(renderer?.root.findAllByProps({ title: "Invitations" })).toHaveLength(0);
    } else {
      await press("Invitations");
      expect(main?.findByProps({ testID: "content-invitations" }).props.active).toBe(true);
    }
    await press("Gigs");
    expect(main?.findByProps({ testID: "content-gigs" }).props.active).toBe(true);
    expect(onReviews).toHaveBeenCalledOnce();
    for (const title of account.accountType === "venue" ? ["Gigs", "Applications"] : ["Gigs", "Applications", "Invitations"]) {
      expect(renderer?.root.findByProps({ title }).props.style).toEqual(themeStyles.dashboardButton);
    }
    expect(reputation?.props.style.height).toBe(dashboardButtonHeight);
  });

  it("shows the band gigs feed immediately without the old navigation", async () => {
    await renderDashboard(band);
    expect(renderer?.root.findByProps({ testID: "content-gigs" }).props.active).toBe(true);
    expect(renderer?.root.findAllByProps({ accessibilityLabel: "Dashboard navigation" })).toHaveLength(0);
    expect(renderer?.root.findAllByProps({ title: "Applications" })).toHaveLength(0);
    expect(renderer?.root.findAllByProps({ title: "Invitations" })).toHaveLength(0);
  });

  it("shows no reputation indicator while loading or for an unreviewed account", async () => {
    let resolve: ((reputation: Reputation) => void) | undefined;
    backend.dashboard.getReputation.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    await renderDashboard(band);
    expect(JSON.stringify(renderer?.toJSON())).not.toContain("Reputation:");
    await act(async () => { resolve?.({ average: 0, reviewCount: 0 }); });
    expect(JSON.stringify(renderer?.toJSON())).not.toContain("Reputation:");
    expect(JSON.stringify(renderer?.toJSON())).not.toContain("Not yet reviewed");
  });

  it("reports reputation failures and retries", async () => {
    backend.dashboard.getReputation.mockRejectedValueOnce(new Error("Reputation offline"));
    await renderDashboard(band);
    expect(JSON.stringify(renderer?.toJSON())).toContain("Reputation offline");
    await press("Retry reputation");
    expect(backend.dashboard.getReputation).toHaveBeenCalledTimes(2);
    expect(renderer?.root.findByProps({ accessibilityLabel: "Reputation: 4.7 out of 5. Open reviews" })).toBeDefined();
  });

  it("reports unstructured reputation failures", async () => {
    backend.dashboard.getReputation.mockRejectedValueOnce("offline");
    await renderDashboard(band);
    expect(JSON.stringify(renderer?.toJSON())).toContain("Could not load reputation.");
  });

  it("waits for the account and focus, and refreshes after workflow changes", async () => {
    navigation.focused = false;
    await renderDashboard(undefined);
    expect(renderer?.root.findByProps({ accessibilityLabel: "Loading account" })).toBeDefined();
    await act(async () => {
      renderer?.update(<DashboardScreen account={band} backend={backend} onReviews={onReviews} renderContent={renderContent} />);
    });
    expect(backend.dashboard.getReputation).not.toHaveBeenCalled();
    navigation.focused = true;
    await act(async () => {
      renderer?.update(<DashboardScreen account={band} backend={backend} onReviews={onReviews} renderContent={renderContent} />);
    });
    expect(backend.dashboard.getReputation).toHaveBeenCalledTimes(1);
    await act(async () => {
      renderer?.update(<DashboardScreen account={band} backend={backend} refreshVersion={1} onReviews={onReviews} renderContent={renderContent} />);
    });
    expect(backend.dashboard.getReputation).toHaveBeenCalledTimes(2);
  });

  it.each(["resolve", "reject"])("ignores an earlier account's late %s", async (outcome) => {
    let resolveOld: ((value: Reputation) => void) | undefined;
    let rejectOld: ((reason: Error) => void) | undefined;
    backend.dashboard.getReputation
      .mockReturnValueOnce(new Promise((resolve, reject) => { resolveOld = resolve; rejectOld = reject; }))
      .mockResolvedValueOnce({ average: 3.2, reviewCount: 2 });
    await renderDashboard(band);
    await act(async () => {
      renderer?.update(<DashboardScreen account={promoter} backend={backend} onReviews={onReviews} renderContent={renderContent} />);
    });
    await act(async () => {
      if (outcome === "resolve") resolveOld?.({ average: 5, reviewCount: 1 });
      else rejectOld?.(new Error("Old account failure"));
    });
    expect(renderer?.root.findByProps({ accessibilityLabel: "Reputation: 3.2 out of 5. Open reviews" })).toBeDefined();
    expect(JSON.stringify(renderer?.toJSON())).not.toContain("Old account failure");
  });

  it("clears the selected content when the account or role changes", async () => {
    await renderDashboard(promoter);
    await press("Invitations");
    await act(async () => {
      renderer?.update(<DashboardScreen account={venue} backend={backend} onReviews={onReviews} renderContent={renderContent} />);
    });
    expect(renderer?.root.findByProps({ testID: "dashboard-content" }).children).toHaveLength(0);
    await press("Applications");
    await act(async () => {
      renderer?.update(<DashboardScreen account={{ ...venue, accountType: "promoter" }} backend={backend}
        onReviews={onReviews} renderContent={renderContent} />);
    });
    expect(renderer?.root.findByProps({ testID: "dashboard-content" }).children).toHaveLength(0);
  });
});
