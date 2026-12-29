import React, { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createBasicProfile } from "../backend/components/profileStore/profileStore";
import type { ConfirmedBooking, GigApplication, LiveEvent, LocalAccount, Profile } from "../shared.types";
import { PromoterGigsScreen } from "./PromoterGigsScreen";

const navigation = vi.hoisted(() => ({ focused: true }));
vi.mock("@react-navigation/native", () => ({ useIsFocused: () => navigation.focused }));
vi.mock("./EmptyGigTumbleweed", () => ({ EmptyGigTumbleweed: "EmptyGigTumbleweed" }));
vi.mock("react-native", () => ({
  Pressable: "Pressable", ActivityIndicator: "ActivityIndicator", RefreshControl: "RefreshControl",
  ScrollView: "ScrollView", Text: "Text", View: "View", StyleSheet: { create: (styles: object) => styles },
  Animated: {
    View: "AnimatedView",
    Value: class {
      interpolate(config: object) { return config; }
      setValue() {}
      stopAnimation() {}
    },
    timing: vi.fn(() => ({ start: vi.fn() })),
  },
  PanResponder: { create: (handlers: object) => ({ panHandlers: handlers }) },
}));

const promoter: LocalAccount = { id: "promoter", username: "Promoter", email: "promoter@example.test", accountType: "promoter" };
const venue: LocalAccount = { id: "venue", username: "The Venue", email: "venue@example.test", accountType: "venue" };
const event: LiveEvent = {
  id: "open", promoterId: promoter.id, title: "Open gig", description: "Music", startsAt: "2030-07-01T18:00:00Z",
  location: "London", venueId: venue.id, ticketPricePence: 0, capacity: 100, status: "open",
  slots: [
    { id: "filled", title: "Headline", genre: "Jazz", startTime: "19:00", durationMinutes: 45,
      status: "filled", financialTerms: { type: "no_guarantee" } },
    { id: "free", title: "Support", genre: "Jazz", startTime: "20:00", durationMinutes: 45,
      status: "available", financialTerms: { type: "no_guarantee" } },
  ],
};
const application: GigApplication = {
  id: "application", eventId: event.id, slotId: "free", bandId: "band", bandName: "Band",
  message: "", status: "pending", createdAt: "2030-01-01T12:00:00Z",
};
const booking: ConfirmedBooking = {
  id: "booking", applicationId: "accepted", eventId: event.id, eventTitle: event.title,
  slotId: "filled", slotTitle: "Headline", promoterId: promoter.id, bandId: "confirmed-band",
  bandName: "Confirmed Band", startsAt: event.startsAt, financialTerms: { type: "no_guarantee" },
  status: "confirmed", confirmedAt: event.startsAt,
};
const backend = {
  getAllProfiles: vi.fn<() => Promise<Profile[]>>(),
  marketplace: {
    getEvents: vi.fn<() => Promise<LiveEvent[]>>(),
    getApplications: vi.fn<() => Promise<GigApplication[]>>(),
    getConfirmedBookings: vi.fn<() => Promise<ConfirmedBooking[]>>(),
  },
};
const onCreate = vi.fn();
const onOpenGig = vi.fn();
const props = () => ({ account: promoter, backend, onCreate, onOpenGig });
let renderer: ReactTestRenderer | undefined;

beforeAll(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); });
beforeEach(() => {
  vi.resetAllMocks();
  navigation.focused = true;
  backend.getAllProfiles.mockResolvedValue([createBasicProfile(venue)]);
  backend.marketplace.getEvents.mockResolvedValue([
    event, { ...event, id: "draft", title: "Draft gig", status: "draft" },
    { ...event, id: "completed", title: "Completed gig", status: "completed" },
    { ...event, id: "cancelled", title: "Cancelled gig", status: "cancelled" },
    { ...event, id: "private", title: "Other promoter gig", promoterId: "other" },
  ]);
  backend.marketplace.getApplications.mockResolvedValue([
    application, { ...application, id: "invited", status: "invited" },
    { ...application, id: "other-app", eventId: "private", bandName: "Private applicant" },
  ]);
  backend.marketplace.getConfirmedBookings.mockResolvedValue([
    booking, { ...booking, id: "private", promoterId: "other", bandName: "Private band" },
    { ...booking, id: "other-event", eventId: "private", bandName: "Other event band" },
    { ...booking, id: "other-slot", slotId: "other", bandName: "Other slot band" },
  ]);
});
afterEach(async () => { if (renderer) await act(async () => { renderer?.unmount(); }); renderer = undefined; });
async function press(title: string) { await act(async () => { renderer?.root.findByProps({ title }).props.onPress(); }); }
function content() {
  return (renderer?.root.findAllByType("Text") ?? []).filter((node) => {
    let parent = node.parent;
    while (parent) {
      if (parent.props.accessibilityElementsHidden) return false;
      parent = parent.parent;
    }
    return true;
  }).map((node) => node.children.join("")).join("\n");
}
async function open(title: string) {
  await act(async () => { renderer?.root.findByProps({ accessibilityLabel: `Open gig ${title}` }).props.onPress(); });
}
async function swipe(dx: number) {
  const faces = renderer?.root.findByProps({ testID: "gig-card-faces" });
  await act(async () => { faces?.props.onPanResponderRelease(null, { dx, dy: 0 }); });
}
const filters = ["Draft", "Published", "Completed", "Cancelled"];

describe("promoter gig feed", () => {
  it("shows owned gig summaries and opens the selected gig or creation", async () => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    const card = renderer?.root.findByProps({ accessibilityLabel: "Open gig Open gig" });
    const summary = (card?.findAllByType("Text") ?? []).map((node) => node.children.join("")).join("\n");
    for (const value of ["Open gig", "Monday 01/07/30", "The Venue, London", "PUBLISHED"]) expect(summary).toContain(value);
    expect(content()).not.toContain("Applications: 2");
    await open("Open gig");
    for (const value of [
      "Applications: 2 | Awaiting responses: 1", "Applications awaiting review: 1",
      "Headline: Confirmed Band", "Support: Unfilled"]) expect(content()).toContain(value);
    for (const value of ["Other promoter gig", "Private applicant", "Private band", "Other event band", "Other slot band"]) {
      expect(content()).not.toContain(value);
    }
    await press("Manage gig");
    expect(onOpenGig).toHaveBeenCalledExactlyOnceWith(event.id);
    await press("New gig");
    expect(onCreate).toHaveBeenCalledOnce();
    expect(renderer?.root.findByProps({ title: "New gig" }).props.style.backgroundColor).toBe("#187642");
    const filterRow = renderer?.root.findByProps({ accessibilityLabel: "Gig filters" });
    expect(filterRow?.findAllByType("View").slice(1).map((cell) => cell.props.style.width)).toEqual(["25%", "25%", "25%", "25%"]);
    expect(filterRow?.findAllByProps({ title: "New gig" })).toHaveLength(0);
    expect(renderer?.root.findAllByProps({ title: "All gigs" })).toHaveLength(0);
  });

  it.each([
    ["Draft", "Draft gig"], ["Published", "Open gig"],
    ["Completed", "Completed gig"], ["Cancelled", "Cancelled gig"],
  ] as const)("filters %s gigs", async (filter, title) => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    for (const item of filters) {
      expect(renderer?.root.findByProps({ title: item }).props.accessibilityState.selected).toBe(true);
      if (item !== filter) await press(item);
    }
    expect(renderer?.root.findByProps({ title: filter }).props.accessibilityState.selected).toBe(true);
    expect(renderer?.root.findByProps({ accessibilityLabel: `Open gig ${title}` })).toBeDefined();
    expect(renderer?.root.findAllByProps({ accessibilityRole: "button" })
      .filter((node) => String(node.props.accessibilityLabel).startsWith("Open gig "))).toHaveLength(1);
    await press(filter);
    expect(renderer?.root.findByProps({ title: filter }).props.accessibilityState.selected).toBe(false);
    expect(renderer?.root.findAllByProps({ accessibilityRole: "button" })
      .filter((node) => String(node.props.accessibilityLabel).startsWith("Open gig "))).toHaveLength(0);
    expect(renderer?.root.findAllByType("EmptyGigTumbleweed")).toHaveLength(0);
    await press("Draft");
    await press("Published");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Draft gig" })).toBeDefined();
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Open gig" })).toBeDefined();
    expect(renderer?.root.findAllByProps({ accessibilityLabel: "Open gig Cancelled gig" })).toHaveLength(0);
  });

  it("does not fetch for non-promoters and reports event loading failures with retry", async () => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} account={{ ...promoter, accountType: "band" }} />); });
    expect(content()).toContain("Only promoters");
    expect(backend.marketplace.getEvents).not.toHaveBeenCalled();
    backend.marketplace.getEvents.mockRejectedValueOnce(new Error("Events unavailable"));
    await act(async () => { renderer?.update(<PromoterGigsScreen {...props()} />); });
    expect(content()).toContain("Events unavailable");
    await press("Retry gigs");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Open gig" })).toBeDefined();
  });

  it("keeps owned gigs manageable without inventing counts when detail requests fail", async () => {
    backend.marketplace.getApplications.mockRejectedValueOnce(new Error("Applications offline"));
    backend.marketplace.getConfirmedBookings.mockRejectedValueOnce(new Error("Bookings offline"));
    backend.getAllProfiles.mockRejectedValueOnce(new Error("Profiles offline"));
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    expect(content()).toContain("Applications offline");
    expect(content()).toContain("Bookings offline");
    expect(content()).toContain("Profiles offline");
    await open("Open gig");
    expect(content()).toContain("Applications unavailable");
    expect(content()).toContain("Headline: Confirmed band unavailable");
    expect(content()).toContain("Venue unavailable");
    expect(content()).not.toContain("Applications: 0");
    await press("Manage gig");
    expect(onOpenGig).toHaveBeenCalledWith(event.id);
    await press("Retry gig details");
    expect(content()).toContain("Applications: 2 | Awaiting responses: 1");
    expect(content()).toContain("Headline: Confirmed Band");
  });

  it("expands and flips to timestamped updates without showing front content on the back", async () => {
    backend.marketplace.getApplications.mockResolvedValue([
      { ...application, message: "We would love to play" },
      { ...application, id: "invited", bandName: "Other Band", status: "invited", invitedAt: "2030-01-02T12:00:00Z" },
      { ...application, id: "accepted", bandName: "Confirmed Band", status: "accepted",
        invitedAt: "2030-01-03T12:00:00Z", respondedAt: "2030-01-04T12:00:00Z" },
    ]);
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    expect(content()).toContain("Music");
    expect(content()).not.toContain("We would love to play");
    await swipe(30);
    expect(content()).toContain('Band - "We would love to play"');
    expect(content()).toContain("12:00, 01/01/30");
    expect(content()).toContain("Other Band invited at 12:00, 02/01/30");
    expect(content().match(/Confirmed Band: confirmed at/g)).toHaveLength(1);
    expect(content()).not.toContain("Open gig");
    expect(content()).not.toContain("Music");
    await swipe(-30);
    expect(content()).toContain("Open gig");
    expect(content()).not.toContain("We would love to play");
    await swipe(-30);
    const back = renderer?.root.findByProps({ testID: "gig-card-back" });
    await act(async () => { back?.findByType("Pressable").props.onPress(); });
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Open gig" }).props.accessibilityState.expanded).toBe(false);
  });

  it("disables flipping without updates and shows the band-style empty state for unmatched filters", async () => {
    backend.marketplace.getEvents.mockResolvedValue([event]);
    backend.marketplace.getApplications.mockResolvedValue([]);
    backend.marketplace.getConfirmedBookings.mockResolvedValue([]);
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    expect(renderer?.root.findAllByProps({ testID: "gig-card-back" })).toHaveLength(0);
    await swipe(30);
    expect(content()).toContain("Open gig");
    for (const item of ["Published", "Completed", "Cancelled"]) await press(item);
    expect(renderer?.root.findAllByType("EmptyGigTumbleweed")).toHaveLength(1);
    expect(content()).not.toContain("No gigs in this filter.");
  });

  it("shows confirmed booking updates even if applications cannot be loaded", async () => {
    backend.marketplace.getApplications.mockRejectedValueOnce(new Error("Applications offline"));
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    await swipe(30);
    expect(content()).toContain("Confirmed Band: confirmed at");
    expect(content()).not.toContain("Applications unavailable");
  });

  it("never shows an earlier promoter's data while switching accounts or after a late response", async () => {
    let resolve: ((events: LiveEvent[]) => void) | undefined;
    backend.marketplace.getEvents.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    const other = { ...promoter, id: "other" };
    backend.marketplace.getEvents.mockResolvedValue([{ ...event, id: "new", title: "New promoter gig", promoterId: other.id }]);
    await act(async () => { renderer?.update(<PromoterGigsScreen {...props()} account={other} />); });
    await act(async () => { resolve?.([event]); });
    expect(content()).toContain("New promoter gig");
    expect(content()).not.toContain("Open gig");
    expect(content()).not.toContain("Confirmed Band");
  });

  it("refreshes the feed when requested and when focus returns", async () => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    backend.marketplace.getEvents.mockResolvedValue([{ ...event, title: "Updated gig" }]);
    const scroll = renderer?.root.findByType("ScrollView");
    await act(async () => { scroll?.props.refreshControl.props.onRefresh(); });
    expect(content()).toContain("Updated gig");
    navigation.focused = false;
    await act(async () => { renderer?.update(<PromoterGigsScreen {...props()} />); });
    navigation.focused = true;
    await act(async () => { renderer?.update(<PromoterGigsScreen {...props()} />); });
    expect(backend.marketplace.getEvents).toHaveBeenCalledTimes(3);
  });
});
