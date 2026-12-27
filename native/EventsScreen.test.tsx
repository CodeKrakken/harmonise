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
    expect(content()).toContain("2030");
    expect(content()).toContain("London");
    expect(content()).toContain("Southside Music");
    expect(content()).toContain("Opening act");
    expect(content()).toContain("Jazz");
    expect(content()).toContain("19:00");
    expect(content()).toContain("45");
    expect(content()).toContain("125.00");
    expect(content()).not.toContain("Filled slot");
    expect(content()).not.toContain("Draft event");
    expect(content()).not.toContain("No available slots");
    expect(backend.marketplace.getEvents).toHaveBeenCalledOnce();
    expect(backend.getAllProfiles).toHaveBeenCalledOnce();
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

  it("refreshes explicitly and when the screen regains focus", async () => {
    await renderEvents();
    backend.marketplace.getEvents.mockResolvedValue([{ ...event, title: "Updated event" }]);
    await act(async () => { renderer?.root.findByProps({ title: "Refresh events" }).props.onPress(); });
    expect(content()).toContain("Updated event");
    expect(backend.marketplace.getEvents).toHaveBeenCalledTimes(2);

    navigation.focused = false;
    await act(async () => { renderer?.update(<EventsScreen account={account} backend={backend} />); });
    navigation.focused = true;
    await act(async () => { renderer?.update(<EventsScreen account={account} backend={backend} />); });
    expect(backend.marketplace.getEvents).toHaveBeenCalledTimes(3);
  });

  it("discards a stale request after a refresh", async () => {
    let resolveOld: ((events: LiveEvent[]) => void) | undefined;
    backend.marketplace.getEvents.mockReturnValueOnce(new Promise((resolve) => { resolveOld = resolve; }));
    await renderEvents();
    await act(async () => { renderer?.root.findByProps({ title: "Refresh events" }).props.onPress(); });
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

  it("offers application submission only to bands and management to bands or promoters", async () => {
    const apply = vi.fn();
    const applications = vi.fn();
    await act(async () => {
      renderer = create(<EventsScreen account={account} backend={backend} onApply={apply} onApplications={applications} />);
    });
    await act(async () => { renderer?.root.findByProps({ title: "Apply for Opening act" }).props.onPress(); });
    expect(apply).toHaveBeenCalledWith(event.id, "slot-1");
    await act(async () => { renderer?.root.findByProps({ title: "Applications and invitations" }).props.onPress(); });
    expect(applications).toHaveBeenCalledOnce();
    await act(async () => {
      renderer?.update(<EventsScreen account={promoter} backend={backend} onApply={apply} onApplications={applications} />);
    });
    expect(renderer?.root.findAllByProps({ title: "Apply for Opening act" })).toHaveLength(0);
    expect(renderer?.root.findByProps({ title: "Applications and invitations" })).toBeDefined();
    await act(async () => {
      renderer?.update(<EventsScreen account={{ ...account, accountType: "venue" }} backend={backend}
        onApply={apply} onApplications={applications} />);
    });
    expect(renderer?.root.findAllByProps({ title: "Applications and invitations" })).toHaveLength(0);
    expect(renderer?.root.findAllByProps({ title: "Apply for Opening act" })).toHaveLength(0);
  });
});
