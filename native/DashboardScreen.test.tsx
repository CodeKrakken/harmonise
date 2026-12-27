import React, { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { LocalAccount, Reputation } from "../shared.types";
import { DashboardScreen } from "./DashboardScreen";
import type { ApplicationView, DashboardDestination } from "./routes";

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
const onNavigate = vi.fn<(destination: DashboardDestination, view?: ApplicationView) => void>();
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
      refreshVersion={refreshVersion} onNavigate={onNavigate} />);
  });
}

async function press(title: string): Promise<void> {
  await act(async () => { renderer?.root.findByProps({ title }).props.onPress(); });
}

describe("native role dashboards", () => {
  it.each([band, promoter, venue])("keeps the main area empty and navigation functional for $accountType", async (account) => {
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
    expect(onNavigate).toHaveBeenLastCalledWith("Reviews");
    await press("Gigs");
    expect(onNavigate).toHaveBeenLastCalledWith("Events");
    await press("Applications");
    expect(onNavigate).toHaveBeenLastCalledWith(
      ...(account.accountType === "venue" ? ["VenueBookings"] : ["Applications", "applications"]),
    );
    if (account.accountType === "venue") {
      expect(renderer?.root.findAllByProps({ title: "Invitations" })).toHaveLength(0);
    } else {
      await press("Invitations");
      expect(onNavigate).toHaveBeenLastCalledWith("Applications", "invitations");
    }
  });

  it("shows loading and empty reputation without inventing a rating", async () => {
    let resolve: ((reputation: Reputation) => void) | undefined;
    backend.dashboard.getReputation.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    await renderDashboard(band);
    expect(renderer?.root.findByProps({ accessibilityLabel: "Reputation: Loading reputation. Open reviews" })).toBeDefined();
    await act(async () => { resolve?.({ average: 0, reviewCount: 0 }); });
    expect(renderer?.root.findByProps({ accessibilityLabel: "Reputation: Not yet reviewed. Open reviews" })).toBeDefined();
  });

  it("reports reputation failures and retries", async () => {
    backend.dashboard.getReputation.mockRejectedValueOnce(new Error("Reputation offline"));
    await renderDashboard(band);
    expect(renderer?.root.findByProps({ accessibilityLabel: "Reputation: Reputation unavailable. Open reviews" })).toBeDefined();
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
      renderer?.update(<DashboardScreen account={band} backend={backend} onNavigate={onNavigate} />);
    });
    expect(backend.dashboard.getReputation).not.toHaveBeenCalled();
    navigation.focused = true;
    await act(async () => {
      renderer?.update(<DashboardScreen account={band} backend={backend} onNavigate={onNavigate} />);
    });
    expect(backend.dashboard.getReputation).toHaveBeenCalledTimes(1);
    await act(async () => {
      renderer?.update(<DashboardScreen account={band} backend={backend} refreshVersion={1} onNavigate={onNavigate} />);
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
      renderer?.update(<DashboardScreen account={promoter} backend={backend} onNavigate={onNavigate} />);
    });
    await act(async () => {
      if (outcome === "resolve") resolveOld?.({ average: 5, reviewCount: 1 });
      else rejectOld?.(new Error("Old account failure"));
    });
    expect(renderer?.root.findByProps({ accessibilityLabel: "Reputation: 3.2 out of 5. Open reviews" })).toBeDefined();
    expect(JSON.stringify(renderer?.toJSON())).not.toContain("Old account failure");
  });
});
