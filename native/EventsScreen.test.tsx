import React, { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createBasicProfile } from "../backend/components/profileStore/profileStore";
import type { LiveEvent, LocalAccount, Profile } from "../shared.types";
import { EventsScreen } from "./EventsScreen";
import { colors, themeStyles } from "./theme";

const navigation = vi.hoisted(() => ({ focused: true }));

vi.mock("@react-navigation/native", () => ({
  useIsFocused: () => navigation.focused,
}));
vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ActivityIndicator: "ActivityIndicator",
  Button: "Button",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
  StyleSheet: { create: (styles: object) => styles },
}));

const account: LocalAccount = {
  id: "band-1", username: "Band", email: "band@example.test", accountType: "band",
};
const promoter: LocalAccount = {
  id: "promoter-1", username: "Southside Music", email: "promoter@example.test", accountType: "promoter",
};
const event: LiveEvent = {
  id: "event-1",
  promoterId: promoter.id,
  title: "Live at the hall",
  description: "An evening of music",
  startsAt: "2030-07-01T18:00:00Z",
  location: "London",
  ticketPricePence: 0,
  capacity: 100,
  status: "open",
  slots: [
    {
      id: "slot-1", title: "Opening act", genre: "Jazz", startTime: "19:00",
      durationMinutes: 45, financialTerms: { type: "fixed_fee", amountPence: 12500 },
      status: "available",
    },
    {
      id: "slot-2", title: "Filled slot", genre: "Rock", startTime: "20:00",
      durationMinutes: 60, financialTerms: { type: "no_guarantee" }, status: "filled",
    },
  ],
};
const backend = {
  marketplace: { getEvents: vi.fn<() => Promise<LiveEvent[]>>() },
  getAllProfiles: vi.fn<() => Promise<Profile[]>>(),
};

let renderer: ReactTestRenderer | undefined;

beforeAll(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

beforeEach(() => {
  vi.resetAllMocks();
  navigation.focused = true;
  backend.marketplace.getEvents.mockResolvedValue([event]);
  backend.getAllProfiles.mockResolvedValue([createBasicProfile(promoter)]);
});

afterEach(async () => {
  if (renderer) await act(async () => { renderer?.unmount(); });
  renderer = undefined;
});

async function renderEvents(): Promise<void> {
  await act(async () => {
    renderer = create(<EventsScreen account={account} backend={backend} />);
  });
}

function content(): string {
  return JSON.stringify(renderer?.toJSON());
}

describe("native events discovery", () => {
  it("shows loading while events are requested", async () => {
    backend.marketplace.getEvents.mockReturnValue(new Promise(() => {}));
    await renderEvents();
    expect(renderer?.root.findByProps({ accessibilityLabel: "Loading events" })).toBeDefined();
    expect(renderer?.root.findByProps({ accessibilityLabel: "Loading events" }).props.color).toBe(colors.primary);
  });

  it("renders available events, their promoter and available slot details", async () => {
    backend.marketplace.getEvents.mockResolvedValue([
      event,
      { ...event, id: "draft", title: "Draft event", status: "draft" },
      { ...event, id: "closed", title: "No available slots", slots: [event.slots[1]] },
    ]);
    await renderEvents();
    expect(content()).toContain("Live at the hall");
    const title = renderer?.root.findAllByType("Text").find((node) => node.children.includes(event.title));
    expect(title?.props.style).toContainEqual({ textAlign: "center" });
    for (const value of ["19:00, Monday 01/07/30", "London", "Promoter: "]) {
      const text = renderer?.root.findAllByType("Text").find((node) => node.children.join("").includes(value));
      expect(text?.props.style).toContainEqual({ textAlign: "center" });
    }
    expect(renderer?.root.findAllByType("Text").some((node) => node.children.join("") === "Events")).toBe(false);
    expect(content()).toContain("19:00, Monday 01/07/30");
    expect(content()).toContain("London");
    expect(content()).toContain("Southside Music");
    expect(content()).not.toContain("Opening act");
    expect(content()).not.toContain("Jazz");
    expect(content()).toContain("19:00");
    expect(content()).toContain("19:45");
    expect(content()).toContain("Fixed fee £125");
    expect(content()).not.toContain("£125.00");
    expect(content()).not.toContain("Location:");
    expect(content()).not.toContain("Filled slot");
    expect(content()).not.toContain("Draft event");
    expect(content()).not.toContain("No available slots");
    expect(content()).not.toContain("Available slots");
    expect(renderer?.root.findAllByProps({ title: "Refresh events" })).toHaveLength(0);
    expect(renderer?.root.findAllByProps({ title: "Applications and invitations" })).toHaveLength(0);
    expect(renderer?.root.findAllByProps({ title: `View tickets for ${event.title}` })).toHaveLength(0);
    expect(backend.marketplace.getEvents).toHaveBeenCalledOnce();
    expect(backend.getAllProfiles).toHaveBeenCalledOnce();
  });

  it.each([
    [{ type: "fixed_fee", amountPence: 12550 } as const, "Fixed fee £125.50"],
    [{ type: "fixed_fee", amountPence: 12501 } as const, "Fixed fee £125.01"],
    [{ type: "guaranteed_minimum_plus_percentage", minimumPence: 10000, percentage: 10 } as const, "£100 guarantee + 10%"],
    [{ type: "guaranteed_minimum_plus_percentage", minimumPence: 10005, percentage: 10 } as const, "£100.05 guarantee + 10%"],
  ])("formats the slot fee without losing non-zero pennies", async (financialTerms, expected) => {
    backend.marketplace.getEvents.mockResolvedValue([{ ...event, slots: [{ ...event.slots[0], financialTerms }] }]);
    await renderEvents();
    expect(content()).toContain(expected);
  });

  it.each([
    ["2030-01-01T00:05:00Z", "00:05, Tuesday 01/01/30"],
    ["2030-06-30T23:05:00Z", "00:05, Monday 01/07/30"],
    ["2026-12-28T12:34:00Z", "12:34, Monday 28/12/26"],
    ["2030-12-31T23:59:00Z", "23:59, Tuesday 31/12/30"],
  ])("formats %s in London time as hour, weekday and date", async (startsAt, expected) => {
    backend.marketplace.getEvents.mockResolvedValue([{ ...event, startsAt }]);
    await renderEvents();
    expect(content()).toContain(expected);
  });

  it("shows an empty state without fetching profiles when no gigs are available", async () => {
    backend.marketplace.getEvents.mockResolvedValue([]);
    await renderEvents();
    expect(content()).toContain("No available events");
    expect(backend.getAllProfiles).not.toHaveBeenCalled();
  });

  it("surfaces event and profile errors and allows retry", async () => {
    backend.marketplace.getEvents.mockRejectedValueOnce(new Error("Events unavailable"));
    backend.getAllProfiles.mockRejectedValueOnce(new Error("Profiles unavailable"));
    await renderEvents();
    expect(content()).toContain("Events unavailable");
    expect(renderer?.root.findByProps({ accessibilityLiveRegion: "polite" }).props.style).toEqual(themeStyles.error);
    await act(async () => { renderer?.root.findByProps({ title: "Retry" }).props.onPress(); });
    expect(content()).toContain("Profiles unavailable");
    await act(async () => { renderer?.root.findByProps({ title: "Retry" }).props.onPress(); });
    expect(content()).toContain("Live at the hall");
  });

  it("indicates when a promoter profile is unavailable", async () => {
    backend.getAllProfiles.mockResolvedValue([]);
    await renderEvents();
    expect(content()).toContain("Promoter profile unavailable");
  });

  it("refreshes when the screen regains focus", async () => {
    await renderEvents();
    backend.marketplace.getEvents.mockResolvedValue([{ ...event, title: "Updated event" }]);
    navigation.focused = false;
    await act(async () => { renderer?.update(<EventsScreen account={account} backend={backend} />); });
    navigation.focused = true;
    await act(async () => { renderer?.update(<EventsScreen account={account} backend={backend} />); });
    expect(content()).toContain("Updated event");
    expect(backend.marketplace.getEvents).toHaveBeenCalledTimes(2);
  });

  it("discards a stale request after a refresh", async () => {
    let resolveOld: ((events: LiveEvent[]) => void) | undefined;
    backend.marketplace.getEvents.mockReturnValueOnce(new Promise((resolve) => { resolveOld = resolve; }));
    await renderEvents();
    await act(async () => { renderer?.update(<EventsScreen account={account} backend={backend} refreshVersion={1} />); });
    expect(content()).toContain("Live at the hall");
    await act(async () => { resolveOld?.([{ ...event, title: "Stale event" }]); });
    expect(content()).not.toContain("Stale event");
    expect(content()).toContain("Live at the hall");
    expect(backend.getAllProfiles).toHaveBeenCalledOnce();
  });

  it("waits for the signed-in account before requesting events", async () => {
    await act(async () => { renderer = create(<EventsScreen account={undefined} backend={backend} />); });
    expect(backend.marketplace.getEvents).not.toHaveBeenCalled();
    await act(async () => { renderer?.update(<EventsScreen account={account} backend={backend} />); });
    expect(backend.marketplace.getEvents).toHaveBeenCalledOnce();
  });

  it("does not display another account's results when the account changes", async () => {
    await renderEvents();
    backend.marketplace.getEvents.mockReturnValueOnce(new Promise(() => {}));
    await act(async () => {
      renderer?.update(<EventsScreen account={{ ...account, id: "band-2" }} backend={backend} />);
    });
    expect(content()).not.toContain("Live at the hall");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Loading events" })).toBeDefined();
  });

  it("only offers management to promoters", async () => {
    const manage = vi.fn();
    await act(async () => {
      renderer = create(<EventsScreen account={account} backend={backend} onManageEvents={manage} />);
    });
    expect(renderer?.root.findAllByProps({ title: "Manage your events" })).toHaveLength(0);
    await act(async () => {
      renderer?.update(<EventsScreen account={promoter} backend={backend} onManageEvents={manage} />);
    });
    await act(async () => { renderer?.root.findByProps({ title: "Manage your events" }).props.onPress(); });
    expect(manage).toHaveBeenCalledOnce();
  });

  it("reloads discovery when a saved event changes while focused", async () => {
    await act(async () => {
      renderer = create(<EventsScreen account={account} backend={backend} refreshVersion={0} />);
    });
    backend.marketplace.getEvents.mockResolvedValue([{ ...event, title: "Newly updated event" }]);
    await act(async () => {
      renderer?.update(<EventsScreen account={account} backend={backend} refreshVersion={1} />);
    });
    expect(backend.marketplace.getEvents).toHaveBeenCalledTimes(2);
    expect(content()).toContain("Newly updated event");
  });

  it("offers application submission only to bands", async () => {
    const apply = vi.fn();
    await act(async () => {
      renderer = create(<EventsScreen account={account} backend={backend} onApply={apply} />);
    });
    await act(async () => { renderer?.root.findByProps({ title: "Apply" }).props.onPress(); });
    expect(apply).toHaveBeenCalledWith(event.id, "slot-1");
    await act(async () => {
      renderer?.update(<EventsScreen account={promoter} backend={backend} onApply={apply} />);
    });
    expect(renderer?.root.findAllByProps({ title: "Apply" })).toHaveLength(0);
    await act(async () => {
      renderer?.update(<EventsScreen account={{ ...account, accountType: "venue" }} backend={backend}
        onApply={apply} />);
    });
    expect(renderer?.root.findAllByProps({ title: "Apply" })).toHaveLength(0);
  });

  it("fits three equal-width slots per row and applies to each event's selected slot", async () => {
    const second = { ...event.slots[0], id: "slot-2", title: "Headline", genre: "Soul", startTime: "20:00" };
    const third = { ...second, id: "slot-3", startTime: "21:00" };
    const fourth = { ...second, id: "slot-4", startTime: "22:00" };
    const otherEvent = { ...event, id: "event-2", title: "Second event", slots: [event.slots[0], second] };
    backend.marketplace.getEvents.mockResolvedValue([{ ...event, slots: [event.slots[0], second, third, fourth] }, otherEvent]);
    const apply = vi.fn();
    await act(async () => { renderer = create(<EventsScreen account={account} backend={backend} onApply={apply} />); });
    const choices = renderer?.root.findAllByProps({ accessibilityRole: "radio" }) ?? [];
    expect(choices).toHaveLength(6);
    expect(choices[0].props.style[0]).toMatchObject({ minHeight: 48 });
    expect(choices[0].parent?.props.style).toMatchObject({ width: "33.333333%", padding: 2 });
    expect(choices[0].parent?.parent?.props.style).toMatchObject({ flexDirection: "row", flexWrap: "wrap" });
    const columns = choices.slice(0, 4).map((choice) => choice.parent?.props.style);
    expect(columns.every((column) => column.width === "33.333333%" && column.padding === 2)).toBe(true);
    const percentage = parseFloat(columns[0].width);
    expect(percentage * 3).toBeLessThanOrEqual(100);
    expect(percentage * 4).toBeGreaterThan(100);
    for (const availableWidth of [224, 280, 400]) {
      expect(availableWidth * percentage / 100 - 4).toBeGreaterThanOrEqual(48);
    }
    const slotDetails = choices[0].findAllByType("Text").map((text) => text.children.join(""));
    expect(slotDetails[0]).toBe("19:00");
    expect(slotDetails).toEqual(expect.arrayContaining(["19:00", "- 19:45"]));
    expect(slotDetails).not.toContain("Jazz");
    expect(slotDetails).not.toContain("Opening act");
    expect(choices[0].props.accessibilityLabel).not.toContain("Jazz");
    expect(choices[0].props.accessibilityLabel).toContain("19:00 - 19:45");
    expect(choices[0].props.accessibilityLabel).not.toContain("minutes");
    expect(slotDetails.some((text) => text.includes("19:00") && text.includes("45"))).toBe(false);
    expect(choices[0].props.accessibilityState.selected).toBe(true);
    expect(choices[1].props.accessibilityState.selected).toBe(false);
    expect(content()).not.toContain("Headline");
    await act(async () => { choices[1].props.onPress(); });
    expect(choices[1].props.accessibilityState.selected).toBe(true);
    expect(choices[4].props.accessibilityState.selected).toBe(true);
    const applyButtons = renderer?.root.findAllByProps({ title: "Apply" }) ?? [];
    await act(async () => { applyButtons[0].props.onPress(); applyButtons[1].props.onPress(); });
    expect(apply).toHaveBeenNthCalledWith(1, "event-1", "slot-2");
    expect(apply).toHaveBeenNthCalledWith(2, "event-2", "slot-1");

    backend.marketplace.getEvents.mockResolvedValue([{ ...event, slots: [event.slots[0]] }]);
    await act(async () => { renderer?.update(<EventsScreen account={account} backend={backend} onApply={apply} refreshVersion={1} />); });
    expect(renderer?.root.findAllByProps({ accessibilityRole: "radio" })).toHaveLength(0);
    await act(async () => { renderer?.root.findByProps({ title: "Apply" }).props.onPress(); });
    expect(apply).toHaveBeenLastCalledWith("event-1", "slot-1");
  });
});
