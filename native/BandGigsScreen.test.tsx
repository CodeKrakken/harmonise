import React, { act } from "react";
import { Animated } from "react-native";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createBasicProfile } from "../backend/components/profileStore/profileStore";
import type { ConfirmedBooking, GigApplication, LiveEvent, LocalAccount, Profile, Reputation } from "../shared.types";
import { BandGigsScreen } from "./BandGigsScreen";
import { Button, colors, themeStyles } from "./theme";

const navigation = vi.hoisted(() => ({ focused: true }));
vi.mock("@react-navigation/native", () => ({ useIsFocused: () => navigation.focused }));
vi.mock("./EmptyGigTumbleweed", () => ({ EmptyGigTumbleweed: "EmptyGigTumbleweed" }));
vi.mock("react-native", () => ({
  Pressable: "Pressable", ActivityIndicator: "ActivityIndicator", ScrollView: "ScrollView", Image: "Image", Modal: "Modal",
  RefreshControl: "RefreshControl", Text: "Text", TextInput: "TextInput", View: "View", BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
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
  StyleSheet: { create: (styles: object) => styles },
}));

const band: LocalAccount = { id: "band", username: "Band", email: "band@example.test", accountType: "band" };
const promoter: LocalAccount = { id: "promoter", username: "Promoter", email: "promoter@example.test", accountType: "promoter" };
const venue: LocalAccount = { id: "venue", username: "Venue", email: "venue@example.test", accountType: "venue" };
const event: LiveEvent = {
  id: "available", promoterId: promoter.id, venueId: venue.id, title: "Available gig", description: "Live music",
  startsAt: "2030-07-01T18:00:00Z", location: "London", ticketPricePence: 0, capacity: 100, status: "open",
  slots: [{ id: "slot", startTime: "19:00", durationMinutes: 45,
    status: "available", financialTerms: { type: "fixed_fee", amountPence: 10000 } }],
};
const application: GigApplication = {
  id: "application", eventId: "applied", bandId: band.id, bandName: "Band",
  message: "Application note", status: "pending", createdAt: "2030-01-01T12:00:00Z",
};
const invitation = (id: string, eventId: string, slotId = "slot") => ({
  id, eventId, slotId, offeredTerms: event.slots[0].financialTerms,
});
const booking: ConfirmedBooking = {
  id: "booking", applicationId: "booking-application", eventId: "confirmed", eventTitle: "Confirmed gig",
  slotId: "slot", promoterId: promoter.id, bandId: band.id, bandName: "Band",
  startsAt: event.startsAt, financialTerms: { type: "no_guarantee" }, status: "confirmed", confirmedAt: event.startsAt,
};
const backend = {
  getAllProfiles: vi.fn<() => Promise<Profile[]>>(),
  reviews: { getReputationFor: vi.fn<(id: string) => Promise<Reputation>>() },
  marketplace: {
    getEvents: vi.fn<() => Promise<LiveEvent[]>>(),
    getApplications: vi.fn<() => Promise<GigApplication[]>>(),
    getBookingHistory: vi.fn<() => Promise<ConfirmedBooking[]>>(),
    applyToGig: vi.fn<(id: string, eventId: string, message: string) => Promise<void>>(),
    inviteToSlot: vi.fn<(id: string, slotId: string, terms: unknown) => Promise<void>>(),
    respondToInvitation: vi.fn<(id: string, response: "accept" | "decline") => Promise<void>>(),
  },
};
const onMarketplaceChanged = vi.fn();
const onMutationError = vi.fn();
const onViewBookings = vi.fn();
let renderer: ReactTestRenderer | undefined;

const props = () => ({ account: band, backend, onMarketplaceChanged, onMutationError, onViewBookings });
const text = () => renderer?.root.findAllByType("Text").filter((node) => {
  let parent = node.parent;
  while (parent) {
    if (parent.props.accessibilityElementsHidden) return false;
    parent = parent.parent;
  }
  return true;
}).map((node) => node.children.join("")).join("\n") ?? "";
async function press(title: string) { await act(async () => { renderer?.root.findByProps({ title }).props.onPress(); }); }
const filters = ["Open", "Applied", "Invited", "Declined", "Confirmed", "Completed", "Cancelled"];
async function selectOnly(...selected: string[]) {
  for (const filter of filters) if (!selected.includes(filter)) await press(filter);
}
async function open(title: string) {
  await act(async () => { renderer?.root.findByProps({ accessibilityLabel: `Open gig ${title}` }).props.onPress(); });
}
async function swipe(dx: number, dy = 0) {
  const faces = renderer?.root.findByProps({ testID: "gig-card-faces" });
  await act(async () => { faces?.props.onPanResponderRelease(null, { dx, dy }); });
}

beforeAll(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); });
beforeEach(() => {
  vi.resetAllMocks();
  navigation.focused = true;
  backend.getAllProfiles.mockResolvedValue([createBasicProfile(promoter), createBasicProfile(venue)]);
  backend.marketplace.applyToGig.mockResolvedValue(undefined);
  backend.reviews.getReputationFor.mockResolvedValue({ average: 4.2, reviewCount: 2 });
  backend.marketplace.getEvents.mockResolvedValue([
    event, { ...event, id: "applied", title: "Applied gig" },
    { ...event, id: "invited", title: "Invited gig" },
    { ...event, id: "declined", title: "Declined gig" },
    { ...event, id: "confirmed", title: "Confirmed gig", slots: [{ ...event.slots[0], status: "filled" }] },
    { ...event, id: "completed", title: "Completed gig", status: "completed" },
    { ...event, id: "other", title: "Another band's gig", status: "completed" },
  ]);
  backend.marketplace.getApplications.mockResolvedValue([
    { ...application, message: "Other gig note" },
    { ...application, id: "invited-app", eventId: "invited", status: "invited", invitation: invitation("invited-app", "invited"), invitedAt: event.startsAt },
    { ...application, id: "declined-app", eventId: "declined", status: "declined" },
    { ...application, id: "other-app", eventId: "other", bandId: "other-band" },
  ]);
  backend.marketplace.getBookingHistory.mockResolvedValue([
    booking, { ...booking, id: "completed-booking", eventId: "completed", eventTitle: "Completed gig" },
    { ...booking, id: "private-booking", eventId: "other", bandId: "other-band" },
  ]);
});
afterEach(async () => { if (renderer) await act(async () => { renderer?.unmount(); }); renderer = undefined; });

describe("band gig feed", () => {
  it("uses blue for selected filters and dark styling for unselected and disabled filters", async () => {
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    const filter = () => renderer!.root.findByProps({ title: "Open" }).findByType("Pressable");
    expect(filter().props.style[1]).toMatchObject({ backgroundColor: colors.filter, borderColor: colors.filterBorder });
    await press("Open");
    expect(filter().props.style[1]).toMatchObject({ backgroundColor: colors.card, borderColor: colors.border });
    const paid = renderer!.root.findByProps({ title: "Paid" }).findByType("Pressable");
    expect(paid.props.disabled).toBe(true);
    expect(paid.props.style[1]).toMatchObject({ backgroundColor: colors.secondaryBackground, borderColor: colors.border });
  });

  it("shows compact gig summaries and expands details in place", async () => {
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    for (const filter of filters) {
      expect(renderer?.root.findByProps({ title: filter }).props.accessibilityState.selected).toBe(true);
    }
    for (const value of ["Available gig", "Applied gig", "Invited gig", "Declined gig", "Confirmed gig", "Completed gig",
      "Promoter", "Venue", "Monday 01/07/30"]) {
      expect(text()).toContain(value);
    }
    const card = renderer?.root.findByProps({ accessibilityLabel: "Open gig Available gig" });
    const rows = card?.findAllByType("View").filter((row) => row.props.style?.justifyContent === "space-between") ?? [];
    expect(rows.map((row) => row.findAllByType("Text").map((node) => node.children.join("")))).toEqual([
      ["Monday 01/07/30", "Venue, London"], ["Available gig", "Promoter", "★★★★☆"],
    ]);
    expect(rows[0].findAllByType("Text")[1].props.style).toContainEqual({ flexShrink: 1, textAlign: "right" });
    expect(rows[1].findAllByType("View").some((node) =>
      node.props.style?.marginLeft === "auto" && node.props.style?.flexShrink === 1)).toBe(true);
    expect(backend.reviews.getReputationFor).toHaveBeenCalledOnce();
    expect(backend.reviews.getReputationFor).toHaveBeenCalledWith(promoter.id);
    expect(card?.props.accessibilityState.expanded).toBe(false);
    expect(card?.props.accessibilityHint).toContain("Promoter reputation 4.2 out of 5");
    expect(card?.props.accessibilityHint).toContain("Venue, London");
    expect(text()).not.toContain("Live music");
    expect(text()).not.toContain("Other gig note");
    await open("Applied gig");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Applied gig" }).props.accessibilityState.expanded).toBe(true);
    expect(text().split("\n")).not.toContain("£100");
    expect(text()).not.toContain("Other gig note");
    expect(text()).not.toContain("19:00, Monday 01/07/30");
    expect(text()).not.toContain("Application status:");
    expect(text()).not.toContain("awaiting promoter response");
    expect(text()).toContain("Available gig");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Gig filters" })).toBeDefined();
    expect(renderer?.root.findAllByType("ScrollView")).toHaveLength(1);
    await open("Applied gig");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Applied gig" }).props.accessibilityState.expanded).toBe(false);
    expect(text()).not.toContain("Other gig note");
    expect(text()).not.toContain("Another band's gig");
    expect(text()).not.toContain("unread");
    expect(text()).not.toContain("hidden");
  });

  it("shows only the city at the right when no venue is assigned", async () => {
    backend.marketplace.getEvents.mockResolvedValue([{ ...event, venueId: undefined }]);
    backend.marketplace.getApplications.mockResolvedValue([]);
    backend.marketplace.getBookingHistory.mockResolvedValue([]);
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    const card = renderer?.root.findByProps({ accessibilityLabel: "Open gig Available gig" });
    const venueText = card?.findAllByType("Text").find((node) => node.children.join("") === "London");
    expect(venueText?.props.style).toContainEqual({ flexShrink: 1, textAlign: "right" });
    expect(card?.props.accessibilityHint).toContain("London");
    expect(card?.props.accessibilityHint).not.toContain("Venue TBC");
  });

  it("retains venue fallbacks when event location or venue profile is unavailable", async () => {
    backend.marketplace.getEvents.mockResolvedValue([
      { ...event, venueId: undefined, location: " " },
      { ...event, id: "missing-venue", title: "Missing venue", venueId: "missing" },
    ]);
    backend.marketplace.getApplications.mockResolvedValue([]);
    backend.marketplace.getBookingHistory.mockResolvedValue([booking]);
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Available gig" }).props.accessibilityHint)
      .toContain("Venue TBC");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Missing venue" }).props.accessibilityHint)
      .toContain("Venue unavailable, London");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Confirmed gig" }).props.accessibilityHint)
      .toContain("Venue TBC");
  });

  it("omits repeated event details and statuses from expanded cards while retaining invitation actions", async () => {
    backend.marketplace.getApplications.mockResolvedValue([{
      ...application, eventId: "invited", status: "invited", invitation: invitation(application.id, "invited"),
      invitedAt: event.startsAt, respondedAt: event.startsAt,
    }]);
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await open("Invited gig");
    const displayed = text().split("\n");
    expect(displayed).toContain("INVITED");
    expect(displayed).toContain("Monday 01/07/30");
    expect(displayed).toContain("Venue, London");
    expect(displayed).not.toContain("19:00, Monday 01/07/30");
    expect(displayed).not.toContain("19:00, Monday 01/07/30 - London");
    expect(displayed).not.toContain("London");
    expect(displayed).not.toContain("available");
    expect(text()).not.toContain("Application status:");
    expect(text()).not.toContain("Invited: 19:00, Monday 01/07/30");
    expect(text()).not.toContain("Responded:");
    expect(text().split("\n")).toContain("£100");
    const accept = renderer?.root.findByProps({ title: "Accept" });
    const decline = renderer?.root.findByProps({ title: "Decline" });
    expect(accept?.parent).toBe(decline?.parent);
    expect(accept?.parent?.props.style).toMatchObject({ flexDirection: "row" });
    expect(accept?.props.style).toMatchObject({ flex: 1 });
    expect(decline?.props.style).toMatchObject({ flex: 1 });
  });

  it("hides slot terms on a published gig and shows a filter-sized Apply button", async () => {
    backend.marketplace.getEvents.mockResolvedValue([{ ...event, slots: [
      { ...event.slots[0], id: "filled", status: "filled" },
      { ...event.slots[0], id: "applied" },
      { ...event.slots[0], id: "eligible", startTime: "20:00",
        financialTerms: { type: "fixed_fee", amountPence: 25000 } },
      { ...event.slots[0], id: "later", financialTerms: { type: "fixed_fee", amountPence: 50000 } },
    ] }]);
    backend.marketplace.getApplications.mockResolvedValue([
      { ...application, eventId: event.id, bandId: "other-band" },
      { ...application, id: "other-event", eventId: "another-event" },
    ]);
    backend.marketplace.getBookingHistory.mockResolvedValue([]);
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await act(async () => {
      renderer?.root.findByProps({ accessibilityLabel: "Gig filters" }).props.onLayout({ nativeEvent: { layout: { width: 400 } } });
    });
    await open("Available gig");
    const apply = renderer?.root.findByProps({ title: "Apply" });
    expect(apply?.props.style).toContainEqual({ width: 86 });
    expect(apply?.props.textStyle).toEqual({ fontSize: 14 });
    expect(apply?.parent?.props.style).toMatchObject({ flexDirection: "row", justifyContent: "space-between" });
    expect(text()).not.toContain("£100");
    expect(text()).not.toContain("£250");
    expect(text()).not.toContain("£500");
    expect(text()).not.toContain("19:00 - 19:45");
    await press("Apply");
    expect(renderer?.root.findByProps({ title: "Submit" }).parent).toBe(apply?.parent);
    expect(renderer?.root.findByProps({ accessibilityLabel: "Add message (optional)" }).props.value).toBe("");
    expect(backend.marketplace.applyToGig).not.toHaveBeenCalled();
  });

  it.each(["header", "another card", "filter"] as const)(
    "resets the application controls when collapsed by %s", async (collapse) => {
      await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
      await open("Available gig");
      await press("Apply");
      await act(async () => {
        renderer?.root.findByProps({ accessibilityLabel: "Add message (optional)" }).props.onChangeText("Saved draft");
      });
      const submit = renderer?.root.findByProps({ title: "Submit" }).props.onPress;
      if (collapse === "header") await open("Available gig");
      else if (collapse === "another card") await open("Applied gig");
      else await press("Invited");
      expect(renderer?.root.findAllByProps({ accessibilityLabel: "Add message (optional)" })).toHaveLength(0);
      await open("Available gig");
      expect(renderer?.root.findByProps({ title: "Apply" })).toBeDefined();
      expect(renderer?.root.findAllByProps({ title: "Submit" })).toHaveLength(0);
      expect(renderer?.root.findAllByProps({ accessibilityLabel: "Add message (optional)" })).toHaveLength(0);
      await act(async () => { submit(); });
      expect(backend.marketplace.applyToGig).not.toHaveBeenCalled();
      await press("Apply");
      expect(renderer?.root.findByProps({ accessibilityLabel: "Add message (optional)" }).props.value).toBe("Saved draft");
    },
  );

  it.each(["  We play jazz  ", ""])("submits an inline application with message %j", async (message) => {
    backend.marketplace.applyToGig.mockImplementation(async () => {
      backend.marketplace.getApplications.mockResolvedValue([{ ...application, eventId: event.id, message: message.trim() }]);
    });
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await open("Available gig");
    const header = renderer?.root.findByProps({ accessibilityLabel: "Open gig Available gig" });
    await press("Apply");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Available gig" })).toBe(header);
    expect(text()).toContain("Add message (optional)");
    expect(renderer?.root.findAllByProps({ title: "Apply" })).toHaveLength(0);
    await act(async () => {
      renderer?.root.findByProps({ accessibilityLabel: "Add message (optional)" }).props.onChangeText(message);
    });
    await press("Submit");
    expect(backend.marketplace.applyToGig).toHaveBeenCalledWith(expect.any(String), event.id, message.trim());
    expect(onMarketplaceChanged).toHaveBeenCalledOnce();
    expect(renderer?.root.findByType("Modal").findByType("Text").children.join("")).toBe("Application submitted.");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Available gig" })
      .findAllByType("Text").some((node) => node.children.join("") === "APPLIED")).toBe(true);
    expect(renderer?.root.findAllByProps({ title: "Submit" })).toHaveLength(0);
    expect(renderer?.root.findAllByProps({ accessibilityLabel: "Add message (optional)" })).toHaveLength(0);
  });

  it.each(["touch", "accessibility action", "Android back"] as const)(
    "keeps the confirmation visible during refresh until dismissed by %s", async (interaction) => {
      let resolveReload: ((items: GigApplication[]) => void) | undefined;
      backend.marketplace.applyToGig.mockImplementation(async () => {
        backend.marketplace.getApplications.mockReturnValue(new Promise((resolve) => { resolveReload = resolve; }));
      });
      await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
      await open("Available gig");
      await press("Apply");
      expect(renderer?.root.findAllByType("Modal")).toHaveLength(0);
      await press("Submit");
      expect(renderer?.root.findByProps({ accessibilityLabel: "Loading gigs" })).toBeDefined();
      const modal = renderer?.root.findByType("Modal");
      expect(modal?.findByType("Text").children.join("")).toBe("Application submitted.");
      const backdrop = modal?.findByProps({ accessibilityRole: "button" });
      expect(backdrop?.props.accessibilityLabel).toContain("Tap anywhere to dismiss");
      await act(async () => {
        if (interaction === "touch") backdrop?.props.onTouchStart();
        else if (interaction === "accessibility action") backdrop?.props.onPress();
        else modal?.props.onRequestClose();
      });
      expect(renderer?.root.findAllByType("Modal")).toHaveLength(0);
      await act(async () => { resolveReload?.([{ ...application, eventId: event.id }]); });
      expect(renderer?.root.findAllByType("Modal")).toHaveLength(0);
      expect(text()).not.toContain("Application submitted.");
    },
  );

  it("keeps the confirmation in a pop-up if refreshing the feed fails", async () => {
    backend.marketplace.applyToGig.mockImplementation(async () => {
      backend.marketplace.getEvents.mockRejectedValue(new Error("Refresh failed"));
    });
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await open("Available gig");
    await press("Apply");
    await press("Submit");
    expect(renderer?.root.findByType("Modal").findByType("Text").children.join("")).toBe("Application submitted.");
    expect(text()).toContain("Refresh failed");
    await act(async () => { renderer?.root.findByType("Modal").props.onRequestClose(); });
    expect(text()).not.toContain("Application submitted.");
    expect(text()).toContain("Refresh failed");
  });

  it("prevents duplicate submissions and retains the draft after an application error", async () => {
    let reject: ((reason: Error) => void) | undefined;
    let resolveReload: ((items: GigApplication[]) => void) | undefined;
    backend.marketplace.applyToGig.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await open("Available gig");
    await press("Apply");
    await act(async () => {
      renderer?.root.findByProps({ accessibilityLabel: "Add message (optional)" }).props.onChangeText("Draft message");
    });
    const submit = renderer?.root.findByProps({ title: "Submit" }).props.onPress;
    await act(async () => { submit(); submit(); });
    expect(backend.marketplace.applyToGig).toHaveBeenCalledOnce();
    expect(renderer?.root.findByProps({ title: "Submit" }).props.disabled).toBe(true);
    expect(renderer?.root.findByProps({ accessibilityLabel: "Submitting application" })).toBeDefined();
    backend.marketplace.getApplications.mockReturnValue(new Promise((resolve) => { resolveReload = resolve; }));
    await act(async () => { reject?.(new Error("Connection lost")); });
    await act(async () => { submit(); });
    expect(backend.marketplace.applyToGig).toHaveBeenCalledOnce();
    await act(async () => { resolveReload?.([]); });
    expect(text()).toContain("Connection lost");
    expect(text()).toContain("may have succeeded");
    expect(renderer?.root.findAllByType("Modal")).toHaveLength(0);
    expect(renderer?.root.findByProps({ accessibilityLabel: "Add message (optional)" }).props.value).toBe("Draft message");
    expect(renderer?.root.findByProps({ title: "Submit" }).props.disabled).toBe(false);
    expect(onMarketplaceChanged).toHaveBeenCalledOnce();
  });

  it("reports an application failure after closing its card", async () => {
    let reject: ((reason: Error) => void) | undefined;
    backend.marketplace.applyToGig.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await open("Available gig");
    await press("Apply");
    await press("Submit");
    await open("Available gig");
    await act(async () => { reject?.(new Error("Connection lost")); });
    expect(onMutationError).toHaveBeenCalledWith(expect.stringContaining("Connection lost"));
    expect(onMarketplaceChanged).toHaveBeenCalledOnce();
  });

  it("does not allow retrying if a failed submission is found on refresh", async () => {
    backend.marketplace.applyToGig.mockImplementation(async () => {
      backend.marketplace.getApplications.mockResolvedValue([{ ...application, eventId: event.id }]);
      throw new Error("Connection lost");
    });
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await open("Available gig");
    await press("Apply");
    const submit = renderer?.root.findByProps({ title: "Submit" }).props.onPress;
    await press("Submit");
    expect(text()).toContain("may have succeeded");
    expect(renderer?.root.findAllByProps({ title: "Submit" })).toHaveLength(0);
    await act(async () => { submit(); });
    expect(backend.marketplace.applyToGig).toHaveBeenCalledOnce();
  });

  it("keeps the submission error visible if refreshing the feed also fails", async () => {
    backend.marketplace.applyToGig.mockImplementation(async () => {
      backend.marketplace.getEvents.mockRejectedValue(new Error("Refresh failed"));
      throw new Error("Connection lost");
    });
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await open("Available gig");
    await press("Apply");
    await press("Submit");
    expect(text()).toContain("Connection lost");
    expect(text()).toContain("may have succeeded");
    expect(text()).toContain("Refresh failed");
  });

  it("does not submit a draft after refreshed data closes the gig", async () => {
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await open("Available gig");
    await press("Apply");
    const submit = renderer?.root.findByProps({ title: "Submit" }).props.onPress;
    backend.marketplace.getEvents.mockResolvedValue([{ ...event, status: "completed" }]);
    await act(async () => { renderer?.update(<BandGigsScreen {...props()} refreshVersion={1} />); });
    await act(async () => { submit(); });
    expect(backend.marketplace.applyToGig).not.toHaveBeenCalled();
    expect(renderer?.root.findAllByProps({ title: "Submit" })).toHaveLength(0);
  });

  it.each(["pending", "invited", "accepted", "declined", "cancelled"] as const)(
    "does not offer Apply for another slot when this band's application is %s",
    async (status) => {
      backend.marketplace.getEvents.mockResolvedValue([{ ...event, slots: [
        event.slots[0], { ...event.slots[0], id: "second" },
      ] }]);
      backend.marketplace.getApplications.mockResolvedValue([{ ...application, eventId: event.id, status }]);
      backend.marketplace.getBookingHistory.mockResolvedValue([]);
      await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
      await open("Available gig");
      expect(renderer?.root.findAllByProps({ title: "Apply" })).toHaveLength(0);
    },
  );

  it("shows agreed terms without Apply when no slot can be applied for", async () => {
    backend.marketplace.getEvents.mockResolvedValue([{ ...event, id: "confirmed", title: "Confirmed gig", status: "completed" }]);
    backend.marketplace.getApplications.mockResolvedValue([]);
    backend.marketplace.getBookingHistory.mockResolvedValue([booking]);
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await open("Confirmed gig");
    expect(text().split("\n")).toContain("No guarantee");
    expect(renderer?.root.findAllByProps({ title: "Apply" })).toHaveLength(0);
  });

  it("keeps multiple invitation actions identifiable and targeted to their slots", async () => {
    backend.marketplace.getEvents.mockResolvedValue([{ ...event, slots: [
      event.slots[0], { ...event.slots[0], id: "second", startTime: "20:00" },
    ] }]);
    backend.marketplace.getApplications.mockResolvedValue([
      { ...application, id: "first-invite", eventId: event.id, status: "invited", invitation: invitation("first-invite", event.id) },
      { ...application, id: "second-invite", eventId: event.id, status: "invited", invitation: invitation("second-invite", event.id, "second") },
    ]);
    backend.marketplace.getBookingHistory.mockResolvedValue([]);
    backend.marketplace.respondToInvitation.mockResolvedValue(undefined);
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await open("Available gig");
    expect(text()).toContain("19:00 - 19:45");
    expect(text()).toContain("20:00 - 20:45");
    await act(async () => {
      renderer?.root.findByProps({ accessibilityLabel: "Accept invitation for Available gig, 20:00" }).props.onPress();
    });
    expect(backend.marketplace.respondToInvitation).toHaveBeenCalledWith("second-invite", "accept");
  });

  it("allows declining an invitation when accepting is unavailable", async () => {
    backend.marketplace.getEvents.mockResolvedValue([{ ...event, status: "cancelled" }]);
    backend.marketplace.getApplications.mockResolvedValue([{ ...application, eventId: event.id, status: "invited" }]);
    backend.marketplace.getBookingHistory.mockResolvedValue([]);
    backend.marketplace.respondToInvitation.mockResolvedValue(undefined);
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await open("Available gig");
    expect(renderer?.root.findAllByProps({ title: "Accept" })).toHaveLength(0);
    await press("Decline");
    expect(backend.marketplace.respondToInvitation).toHaveBeenCalledWith(application.id, "decline");
  });

  it("shows chronological updates and application messages without duplicating bookings or leaking other bands", async () => {
    const confirmedBooking: ConfirmedBooking = {
      ...booking, applicationId: application.id, confirmedAt: "2030-01-03T12:00:00Z", status: "cancelled",
    };
    backend.marketplace.getEvents.mockResolvedValue([{
      ...event, id: "confirmed", title: "Confirmed gig", status: "cancelled", cancelledAt: "2030-01-04T12:00:00Z",
    }]);
    backend.marketplace.getApplications.mockResolvedValue([
      { ...application, eventId: "confirmed", status: "cancelled", statusBeforeCancellation: "accepted",
        invitedAt: "2030-01-02T12:00:00Z", respondedAt: confirmedBooking.confirmedAt, booking: confirmedBooking },
      { ...application, id: "other-band", eventId: "confirmed", bandId: "other-band", message: "Private message" },
    ]);
    backend.marketplace.getBookingHistory.mockResolvedValue([confirmedBooking]);
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await open("Confirmed gig");
    expect(text()).not.toContain("Posted:");
    await swipe(26);
    const displayed = text().split("\n");
    const updates = [
      'You - "Application note"',
      "Applied at 12:00, 01/01/30",
      "Invited at 12:00, 02/01/30",
      "Confirmed at 12:00, 03/01/30",
      "Cancelled at 12:00, 04/01/30",
    ];
    expect(displayed.slice(-updates.length)).toEqual(updates);
    expect(displayed.filter((item) => item.startsWith("Confirmed at"))).toHaveLength(1);
    const back = renderer?.root.findByProps({ testID: "gig-card-back" });
    for (const line of back?.findAllByType("Text") ?? []) {
      expect(line.props.style).toEqual(themeStyles.secondaryText);
    }
    expect(text()).not.toContain("date and time unavailable");
    expect(text()).not.toContain("Private message");
    expect(renderer?.root.findAllByProps({ title: "View confirmed bookings" })).toHaveLength(0);
  });

  it("flips the entire card on horizontal swipes and accommodates the taller back", async () => {
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    const header = renderer?.root.findByProps({ accessibilityLabel: "Open gig Applied gig" });
    const summaryBefore = header?.findAllByType("Text").map((node) => node.children.join(""));
    await open("Applied gig");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Applied gig" })).toBe(header);
    const faces = renderer?.root.findByProps({ testID: "gig-card-faces" });
    const front = renderer?.root.findByProps({ testID: "gig-card-front" });
    const back = renderer?.root.findByProps({ testID: "gig-card-back" });
    expect(text()).toContain("APPLIED");
    expect(back?.props.accessibilityElementsHidden).toBe(true);
    expect(text()).not.toContain("Other gig note");
    await act(async () => {
      back?.findAllByType("View").find((view) => view.props.onLayout)?.props.onLayout({ nativeEvent: { layout: { height: 320 } } });
    });
    expect(front?.props.style).toContainEqual(expect.objectContaining({ minHeight: 320 }));
    for (const title of ["Show updates", "Close gig", "Show gig details"]) {
      expect(renderer?.root.findAllByProps({ title })).toHaveLength(0);
    }
    expect(faces?.props.onMoveShouldSetPanResponderCapture(null, { dx: 12, dy: 5 })).toBe(false);
    expect(faces?.props.onMoveShouldSetPanResponderCapture(null, { dx: -12, dy: 5 })).toBe(false);
    expect(faces?.props.onMoveShouldSetPanResponderCapture(null, { dx: 26, dy: 5 })).toBe(true);
    expect(faces?.props.onMoveShouldSetPanResponderCapture(null, { dx: -26, dy: 5 })).toBe(true);
    expect(faces?.props.onMoveShouldSetPanResponderCapture(null, { dx: 22, dy: 60 })).toBe(false);
    await swipe(15);
    await swipe(-26, 30);
    expect(text()).not.toContain("Other gig note");
    await swipe(26, 5);
    expect(text()).toContain("Other gig note");
    expect(text()).not.toContain("APPLIED");
    expect(text()).not.toContain("Applied gig");
    expect(text()).not.toContain("Live music");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Applied gig" })).toBe(header);
    expect(header?.findAllByType("Text").map((node) => node.children.join(""))).toEqual(summaryBefore);
    expect(front?.props.accessibilityElementsHidden).toBe(true);
    expect(back?.props.accessibilityElementsHidden).toBe(false);
    expect(front?.props.style).toContainEqual(expect.objectContaining({ minHeight: 320 }));
    expect(faces?.props.onMoveShouldSetPanResponderCapture(null, { dx: -12, dy: 5 })).toBe(false);
    expect(faces?.props.onMoveShouldSetPanResponderCapture(null, { dx: 12, dy: 5 })).toBe(false);
    await swipe(-26, 5);
    expect(text()).not.toContain("Other gig note");
    expect(front?.props.accessibilityElementsHidden).toBe(false);
    expect(text()).toContain("Applied gig");
    expect(front?.props.style).toContainEqual(expect.objectContaining({ minHeight: 320 }));
  });

  it("flips in the swipe direction from either face and resets after closing", async () => {
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await open("Applied gig");
    for (const [dx, showingBack, target] of [
      [-26, true, -1], [-26, false, -2], [26, true, -1], [26, false, 0],
      [26, true, 1], [26, false, 2], [-26, true, 1],
    ] as const) {
      await swipe(dx, 5);
      expect(renderer?.root.findByProps({ testID: "gig-card-front" }).props.accessibilityElementsHidden).toBe(showingBack);
      expect(text().includes("Other gig note")).toBe(showingBack);
      expect(vi.mocked(Animated.timing).mock.lastCall?.[1].toValue).toBe(target);
    }
    await swipe(26);
    await open("Applied gig");
    await open("Applied gig");
    await swipe(-26);
    expect(vi.mocked(Animated.timing).mock.lastCall?.[1].toValue).toBe(-1);
  });

  it("offers screen-reader actions to flip and close without visible controls", async () => {
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await open("Applied gig");
    const header = renderer?.root.findByProps({ accessibilityLabel: "Open gig Applied gig" });
    expect(header?.props.accessibilityHint).toContain("Swipe left or right for updates");
    expect(header?.props.accessibilityActions).toContainEqual({ name: "showUpdates", label: "Show updates" });
    await act(async () => { header?.props.onAccessibilityAction({ nativeEvent: { actionName: "showUpdates" } }); });
    expect(text()).toContain("Other gig note");
    expect(header?.props.accessibilityActions).toContainEqual({ name: "showDetails", label: "Show gig details" });
    expect(header?.props.accessibilityHint).toContain("Swipe left or right");
    const back = renderer?.root.findByProps({ testID: "gig-card-back" })?.findByProps({ accessibilityRole: "none" });
    expect(back?.props.accessibilityHint).toContain("Swipe left or right");
    expect(back?.props.accessibilityActions).toContainEqual({ name: "showDetails", label: "Show gig details" });
    await act(async () => { back?.props.onAccessibilityAction({ nativeEvent: { actionName: "showDetails" } }); });
    expect(text()).not.toContain("Other gig note");
    await swipe(26);
    await act(async () => { back?.props.onAccessibilityAction({ nativeEvent: { actionName: "closeGig" } }); });
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Applied gig" }).props.accessibilityState.expanded).toBe(false);
  });

  it("leaves the back open on a tap and returns to the front only on a swipe", async () => {
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await open("Applied gig");
    await swipe(26);
    expect(text()).toContain("Other gig note");
    const back = renderer?.root.findByProps({ testID: "gig-card-back" })?.findByProps({ accessibilityRole: "none" });
    const faces = renderer?.root.findByProps({ testID: "gig-card-faces" });
    expect(back?.props.onPress).toBeUndefined();
    expect(faces?.props.onMoveShouldSetPanResponderCapture(null, { dx: 0, dy: 0 })).toBe(false);
    vi.mocked(Animated.timing).mockClear();
    await swipe(0);
    expect(Animated.timing).not.toHaveBeenCalled();
    expect(text()).toContain("Other gig note");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Applied gig" }).props.accessibilityState.expanded).toBe(true);
    await swipe(-26);
    expect(text()).not.toContain("Other gig note");
    expect(renderer?.root.findByProps({ testID: "gig-card-front" }).props.accessibilityElementsHidden).toBe(false);
  });

  it("collapses from the expanded front background without intercepting Apply", async () => {
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await open("Available gig");
    const close = renderer?.root.findByProps({ testID: "gig-card-front-close" });
    const apply = renderer?.root.findByProps({ title: "Apply" });
    let ancestor = apply?.parent;
    while (ancestor) {
      expect(ancestor).not.toBe(close);
      ancestor = ancestor.parent;
    }
    await press("Apply");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Add message (optional)" })).toBeDefined();
    await act(async () => { close?.props.onPress(); });
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Available gig" }).props.accessibilityState.expanded).toBe(false);
    await open("Available gig");
    expect(renderer?.root.findByProps({ title: "Apply" })).toBeDefined();
    expect(renderer?.root.findAllByProps({ accessibilityLabel: "Add message (optional)" })).toHaveLength(0);
  });

  it("does not show the confirmed bookings button on an accepted gig", async () => {
    backend.marketplace.getEvents.mockResolvedValue([{ ...event, id: "confirmed", title: "Confirmed gig" }]);
    backend.marketplace.getApplications.mockResolvedValue([
      { ...application, eventId: "confirmed", status: "accepted", booking, invitedAt: event.startsAt },
    ]);
    backend.marketplace.getBookingHistory.mockResolvedValue([booking]);
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await open("Confirmed gig");
    await swipe(26);
    expect(text()).toContain("Confirmed at");
    expect(renderer?.root.findAllByProps({ title: "View confirmed bookings" })).toHaveLength(0);
  });

  it("omits unavailable timestamps and formats dated events without inventing messages", async () => {
    backend.marketplace.getEvents.mockResolvedValue([{ ...event, status: "open" }]);
    backend.marketplace.getApplications.mockResolvedValue([
      { ...application, eventId: event.id, status: "declined", message: "",
        invitedAt: "2030-01-02T12:00:00Z", respondedAt: "2030-01-03T12:00:00Z" },
      { ...application, id: "cancelled", eventId: event.id, status: "cancelled",
        statusBeforeCancellation: "pending", message: "" },
    ]);
    backend.marketplace.getBookingHistory.mockResolvedValue([]);
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await open("Available gig");
    await swipe(26);
    expect(text()).toContain("Declined at 12:00, 03/01/30");
    expect(text()).not.toContain("Cancelled at");
    expect(text()).not.toContain("date and time unavailable");
    expect(text()).not.toContain("Application note");
  });

  it("does not flip a gig with no update data", async () => {
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await open("Available gig");
    const header = renderer?.root.findByProps({ accessibilityLabel: "Open gig Available gig" });
    const faces = renderer?.root.findByProps({ testID: "gig-card-faces" });
    expect(header?.props.accessibilityActions).toBeUndefined();
    expect(header?.props.accessibilityHint).not.toContain("Swipe");
    expect(faces?.props.onMoveShouldSetPanResponderCapture(null, { dx: 26, dy: 0 })).toBe(false);
    expect(faces?.props.onMoveShouldSetPanResponderCapture(null, { dx: -26, dy: 0 })).toBe(false);
    await swipe(26);
    await swipe(-26);
    expect(text()).toContain("Live music");
    expect(renderer?.root.findAllByProps({ testID: "gig-card-back" })).toHaveLength(0);
  });

  it("shows a message without inventing an absent timestamp", async () => {
    backend.marketplace.getApplications.mockResolvedValue([{ ...application, eventId: event.id, createdAt: "" }]);
    backend.marketplace.getBookingHistory.mockResolvedValue([]);
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await open("Available gig");
    await swipe(26);
    expect(text()).toContain('You - "Application note"');
    expect(text()).not.toContain("date and time unavailable");
    expect(text()).not.toContain("Applied at");
  });

  it("formats update timestamps without weekdays and observes London daylight saving time", async () => {
    backend.marketplace.getApplications.mockResolvedValue([{
      ...application, eventId: event.id, message: "", createdAt: "2026-12-28T11:09:00Z",
      status: "invited", invitation: invitation(application.id, application.eventId), invitedAt: "2030-07-01T18:00:00Z",
    }]);
    backend.marketplace.getBookingHistory.mockResolvedValue([]);
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await open("Available gig");
    await swipe(26);
    expect(text().split("\n")).toContain("Applied at 11:09, 28/12/26");
    expect(text().split("\n")).toContain("Invited at 19:00, 01/07/30");
  });

  it("shows each existing filter status above the date in its requested colour", async () => {
    backend.marketplace.getEvents.mockResolvedValue([
      event,
      ...["applied", "invited", "declined"].map((id) => ({ ...event, id, title: `${id} gig` })),
      { ...event, id: "confirmed", title: "confirmed gig", slots: [{ ...event.slots[0], status: "filled" }] },
      { ...event, id: "completed", title: "completed gig", status: "completed" },
      { ...event, id: "cancelled", title: "cancelled gig", status: "cancelled" },
    ]);
    backend.marketplace.getApplications.mockResolvedValue([
      { ...application, eventId: "applied", status: "pending" },
      { ...application, id: "invited", eventId: "invited", status: "invited" },
      { ...application, id: "declined", eventId: "declined", status: "declined" },
    ]);
    backend.marketplace.getBookingHistory.mockResolvedValue([
      booking, { ...booking, id: "completed", eventId: "completed" },
      { ...booking, id: "cancelled", eventId: "cancelled", status: "cancelled" },
    ]);
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    for (const [title, status, color] of [
      ["Available gig", "OPEN", "#FFBF47"],
      ["applied gig", "APPLIED", "#FFBF47"],
      ["invited gig", "INVITED", colors.success],
      ["declined gig", "DECLINED", colors.error],
      ["confirmed gig", "CONFIRMED", colors.success],
      ["completed gig", "COMPLETED", colors.background],
      ["cancelled gig", "CANCELLED", colors.error],
    ]) {
      const card = renderer?.root.findByProps({ accessibilityLabel: `Open gig ${title}` });
      const texts = card?.findAllByType("Text") ?? [];
      expect(texts[0].children.join("")).toBe(status);
      expect(texts[0].props.style).toContainEqual({ color });
      expect(texts[1].children.join("")).toBe("Monday 01/07/30");
      expect(card?.props.accessibilityHint).toContain(`Status: ${status[0]}${status.slice(1).toLowerCase()}`);
      if (status === "COMPLETED") expect(texts[0].props.style)
        .toContainEqual(expect.objectContaining({ backgroundColor: colors.secondaryText }));
    }
  });

  it("shows every matching status even when a single filter is selected", async () => {
    backend.marketplace.getEvents.mockResolvedValue([{ ...event, id: "multi", title: "Multiple slots" }]);
    backend.marketplace.getApplications.mockResolvedValue([
      { ...application, id: "pending", eventId: "multi", status: "pending" },
      { ...application, id: "invited", eventId: "multi", status: "invited" },
      { ...application, id: "declined", eventId: "multi", status: "declined" },
    ]);
    backend.marketplace.getBookingHistory.mockResolvedValue([]);
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await selectOnly("Invited");
    const card = renderer?.root.findByProps({ accessibilityLabel: "Open gig Multiple slots" });
    expect(card?.findAllByType("Text").slice(0, 3).map((node) => node.children.join("")))
      .toEqual(["APPLIED", "INVITED", "DECLINED"]);
    expect(card?.props.accessibilityHint).toContain("Status: Applied, Invited, Declined");
  });

  it.each(["event", "application", "booking"] as const)(
    "shows a declined gig only as declined when its %s is also cancelled", async (cancelled) => {
      backend.marketplace.getEvents.mockResolvedValue([{
        ...event, id: "declined-cancelled", title: "Declined and cancelled",
        status: cancelled === "event" ? "cancelled" : "open",
      }]);
      backend.marketplace.getApplications.mockResolvedValue([
        { ...application, id: "declined", eventId: "declined-cancelled", status: "declined" },
        ...(cancelled === "application" ? [{
          ...application, id: "cancelled", eventId: "declined-cancelled", status: "cancelled" as const,
        }] : []),
      ]);
      backend.marketplace.getBookingHistory.mockResolvedValue(cancelled === "booking"
        ? [{ ...booking, eventId: "declined-cancelled", status: "cancelled" }] : []);
      await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
      const card = renderer?.root.findByProps({ accessibilityLabel: "Open gig Declined and cancelled" });
      expect(card?.findAllByType("Text")[0].children.join("")).toBe("DECLINED");
      expect(card?.findAllByType("Text").some((node) => node.children.join("") === "CANCELLED")).toBe(false);
      expect(card?.props.accessibilityHint).toContain("Status: Declined");
      expect(card?.props.accessibilityHint).not.toContain("Cancelled");
      if (cancelled === "event") {
        await open("Declined and cancelled");
        expect(text()).not.toContain("Event cancelled");
        await open("Declined and cancelled");
      }
      await selectOnly("Declined");
      expect(text()).toContain("Declined and cancelled");
      await press("Declined");
      await press("Cancelled");
      expect(renderer?.root.findAllByProps({ accessibilityLabel: "Open gig Declined and cancelled" })).toHaveLength(0);
    },
  );

  it("does not display profile thumbnails even when images are available", async () => {
    backend.getAllProfiles.mockResolvedValue([
      { ...createBasicProfile(promoter), profileImage: "https://example.test/promoter.png" },
      { ...createBasicProfile(venue), profileImage: "https://example.test/venue.png" },
    ]);
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    const card = renderer?.root.findByProps({ accessibilityLabel: "Open gig Available gig" });
    expect(card?.findAllByType("Image")).toHaveLength(0);
    expect(card?.findAllByProps({ testID: "venue-thumbnail" })).toHaveLength(0);
    expect(card?.findAllByProps({ testID: "promoter-thumbnail" })).toHaveLength(0);
  });

  it("omits stars for unreviewed promoters and reports rating failures without hiding gigs", async () => {
    backend.reviews.getReputationFor.mockResolvedValueOnce({ average: 0, reviewCount: 0 })
      .mockRejectedValueOnce(new Error("Reviews offline"))
      .mockResolvedValueOnce({ average: 5, reviewCount: 1 });
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    expect(text()).not.toContain("★");
    expect(text()).not.toContain("Rating unavailable");
    await act(async () => { renderer?.update(<BandGigsScreen {...props()} refreshVersion={1} />); });
    expect(text()).toContain("Available gig");
    expect(text()).toContain("Rating unavailable");
    const card = renderer?.root.findByProps({ accessibilityLabel: "Open gig Available gig" });
    expect(card?.findByProps({ accessibilityLabel: "Promoter rating unavailable: Reviews offline" })).toBeDefined();
    await act(async () => { renderer?.update(<BandGigsScreen {...props()} refreshVersion={2} />); });
    expect(text()).toContain("★★★★★");
    expect(text()).not.toContain("Rating unavailable");
  });

  it("uses each gig's promoter rating and ignores ratings returned for a previous account", async () => {
    let resolveOld: ((value: Reputation) => void) | undefined;
    const otherPromoter = { ...promoter, id: "other-promoter", username: "Other promoter" };
    backend.getAllProfiles.mockResolvedValue([
      createBasicProfile(promoter), createBasicProfile(otherPromoter), createBasicProfile(venue),
    ]);
    backend.marketplace.getEvents.mockResolvedValue([
      event, { ...event, id: "other-gig", title: "Other promoter gig", promoterId: otherPromoter.id },
    ]);
    backend.marketplace.getApplications.mockResolvedValue([]);
    backend.marketplace.getBookingHistory.mockResolvedValue([]);
    backend.reviews.getReputationFor.mockImplementation((id) => id === promoter.id
      ? new Promise((resolve) => { resolveOld = resolve; })
      : Promise.resolve({ average: 3, reviewCount: 1 }));
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Other promoter gig" }).props.accessibilityHint)
      .toContain("Promoter reputation 3.0 out of 5");
    backend.reviews.getReputationFor.mockResolvedValue({ average: 0, reviewCount: 0 });
    await act(async () => { renderer?.update(<BandGigsScreen {...props()} account={{ ...band, id: "other-band" }} />); });
    await act(async () => { resolveOld?.({ average: 5, reviewCount: 1 }); });
    expect(text()).not.toContain("★");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Available gig" }).props.accessibilityHint)
      .not.toContain("reputation");
  });

  it.each([
    ["Open", "Available gig", "Confirmed gig"], ["Applied", "Applied gig", "Invited gig"],
    ["Invited", "Invited gig", "Applied gig"], ["Confirmed", "Confirmed gig", "Completed gig"],
    ["Declined", "Declined gig", "Invited gig"],
    ["Completed", "Completed gig", "Confirmed gig"],
  ])("filters %s gigs in place", async (filter, included, excluded) => {
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await selectOnly(filter);
    expect(text()).toContain(included);
    expect(text()).not.toContain(excluded);
    expect(renderer?.root.findByProps({ title: filter }).props.accessibilityState.selected).toBe(true);
  });

  it("combines selected filters and shows nothing when none are selected", async () => {
    backend.marketplace.getApplications.mockResolvedValue([
      application, { ...application, id: "declined", eventId: "invited", status: "declined" },
    ]);
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    expect(renderer?.root.findAllByProps({ title: "All" })).toHaveLength(0);
    const filterBar = renderer?.root.findByProps({ accessibilityLabel: "Gig filters" });
    expect(filterBar?.props.style).toMatchObject({ flexDirection: "row", flexWrap: "wrap" });
    expect(filterBar?.children).toHaveLength(8);
    expect(filterBar?.children.map((cell) => cell.findByType(Button).props.title))
      .toEqual(["Open", "Applied", "Invited", "Declined", "Confirmed", "Completed", "Cancelled", "Paid"]);
    expect(renderer?.root.findByProps({ title: "Paid" }).props).toMatchObject({
      disabled: true, accessibilityState: { selected: false },
    });
    const paid = renderer?.root.findByProps({ title: "Paid" });
    expect(paid?.findByType("Pressable").props.accessibilityState.disabled).toBe(true);
    expect(paid?.findByType("Text").props.style).toContainEqual(themeStyles.disabledText);
    for (const filter of [...filters, "Paid"]) {
      const button = renderer?.root.findByProps({ title: filter });
      expect(button?.parent?.props.style).toMatchObject({ width: "25%" });
      expect(button?.props.style).toMatchObject({ width: "100%", paddingHorizontal: 1 });
      const label = button?.findByType("Text");
      expect(label?.props.style).toContainEqual({ fontSize: 11, alignSelf: "stretch" });
      expect(label?.props.adjustsFontSizeToFit).not.toBe(true);
    }
    expect(text()).toContain("Invited gig");
    for (const filter of filters) await press(filter);
    expect(renderer?.root.findAllByProps({ accessibilityLabel: "Open gig Available gig" })).toHaveLength(0);
    expect(text()).not.toContain("No gigs in this filter.");
    expect(renderer?.root.findAllByType("EmptyGigTumbleweed")).toHaveLength(0);
    await press("Open");
    await press("Applied");
    expect(text()).toContain("Available gig");
    expect(text()).toContain("Applied gig");
    expect(text()).not.toContain("Confirmed gig");
    expect(renderer?.root.findByProps({ title: "Open" }).props.accessibilityState.selected).toBe(true);
    expect(renderer?.root.findByProps({ title: "Applied" }).props.accessibilityState.selected).toBe(true);
    await press("Open");
    expect(text()).not.toContain("Available gig");
    expect(text()).toContain("Applied gig");
    await press("Applied");
    expect(renderer?.root.findAllByProps({ accessibilityLabel: "Open gig Available gig" })).toHaveLength(0);
    expect(renderer?.root.findAllByProps({ accessibilityLabel: "Open gig Applied gig" })).toHaveLength(0);
    expect(text()).not.toContain("No gigs in this filter.");
    expect(renderer?.root.findAllByType("EmptyGigTumbleweed")).toHaveLength(0);
  });

  it("shows a tumbleweed only while selected filters have no gigs", async () => {
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    expect(renderer?.root.findAllByType("EmptyGigTumbleweed")).toHaveLength(0);
    await selectOnly("Cancelled");
    expect(renderer?.root.findByType("EmptyGigTumbleweed").props.active).toBe(true);
    expect(text()).not.toContain("No gigs in this filter.");
    await act(async () => { renderer?.update(<BandGigsScreen {...props()} active={false} />); });
    expect(renderer?.root.findByType("EmptyGigTumbleweed").props.active).toBe(false);
    await act(async () => { renderer?.update(<BandGigsScreen {...props()} active />); });
    await press("Applied");
    expect(renderer?.root.findAllByType("EmptyGigTumbleweed")).toHaveLength(0);
    expect(text()).toContain("Applied gig");
  });

  it("shows a tumbleweed when all selected filters are empty", async () => {
    backend.marketplace.getEvents.mockResolvedValue([]);
    backend.marketplace.getApplications.mockResolvedValue([]);
    backend.marketplace.getBookingHistory.mockResolvedValue([]);
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    expect(renderer?.root.findAllByType("EmptyGigTumbleweed")).toHaveLength(1);
    expect(text()).not.toContain("No gigs in this filter.");
  });

  it("updates the Declined filter when an invitation is declined without showing other bands' applications", async () => {
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await selectOnly("Declined");
    expect(text()).toContain("Declined gig");
    expect(text()).not.toContain("Invited gig");
    backend.marketplace.getApplications.mockResolvedValue([
      { ...application, id: "invited-app", eventId: "invited", status: "declined" },
      { ...application, id: "other-app", eventId: "other", bandId: "other-band", status: "declined" },
    ]);
    await act(async () => { renderer?.update(<BandGigsScreen {...props()} refreshVersion={1} />); });
    expect(text()).toContain("Invited gig");
    expect(text()).not.toContain("Declined gig");
    expect(text()).not.toContain("Another band's gig");
  });

  it("shows cancelled events, applications and bookings for the band in the Cancelled filter", async () => {
    backend.marketplace.getEvents.mockResolvedValue([
      { ...event, id: "cancelled-event", title: "Cancelled event", status: "cancelled",
        cancelledAt: event.startsAt, statusBeforeCancellation: "open" },
      { ...event, id: "cancelled-application", title: "Cancelled application" },
      { ...event, id: "cancelled-booking", title: "Cancelled booking" },
      { ...event, id: "other-cancelled", title: "Another band's cancellation", status: "cancelled",
        cancelledAt: event.startsAt, statusBeforeCancellation: "open" },
      event,
    ]);
    backend.marketplace.getApplications.mockResolvedValue([
      { ...application, id: "cancelled-app", eventId: "cancelled-application", status: "cancelled" },
      { ...application, id: "other-app", eventId: "other-cancelled", bandId: "other-band", status: "cancelled" },
      { ...application, id: "other-declined", eventId: "cancelled-event", bandId: "other-band", status: "declined" },
    ]);
    backend.marketplace.getBookingHistory.mockResolvedValue([
      { ...booking, id: "event-booking", eventId: "cancelled-event" },
      { ...booking, id: "cancelled-booking", eventId: "cancelled-booking", status: "cancelled" },
    ]);
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await selectOnly("Cancelled");
    expect(text()).toContain("Cancelled event");
    expect(text()).toContain("Cancelled application");
    expect(text()).toContain("Cancelled booking");
    expect(text()).not.toContain("Another band's cancellation");
    expect(text()).not.toContain("Available gig");
  });

  it("preserves filter choices on refresh and resets them for a different band", async () => {
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await selectOnly("Open");
    await act(async () => { renderer?.update(<BandGigsScreen {...props()} refreshVersion={1} />); });
    expect(renderer?.root.findByProps({ title: "Applied" }).props.accessibilityState.selected).toBe(false);
    await act(async () => { renderer?.update(<BandGigsScreen {...props()} account={{ ...band, id: "other-band" }} />); });
    for (const filter of filters) {
      expect(renderer?.root.findByProps({ title: filter }).props.accessibilityState.selected).toBe(true);
    }
  });

  it.each(["pending", "invited", "accepted", "declined", "cancelled"] as const)(
    "excludes a gig from Available after the band has applied, including %s applications", async (status) => {
      backend.marketplace.getEvents.mockResolvedValue([{
        ...event, slots: [event.slots[0], { ...event.slots[0], id: "another-slot" }],
      }]);
      backend.marketplace.getApplications.mockResolvedValue([]);
      backend.marketplace.getBookingHistory.mockResolvedValue([]);
      await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
      await selectOnly("Open");
      expect(text()).toContain("Available gig");

      backend.marketplace.getApplications.mockResolvedValue([{ ...application, eventId: event.id, status }]);
      await act(async () => { renderer?.update(<BandGigsScreen {...props()} refreshVersion={1} />); });
      expect(text()).not.toContain("Available gig");
      if (status === "pending") {
        await press("Applied");
        expect(text()).toContain("Available gig");
      }
    },
  );

  it("keeps a gig available when only another band has applied", async () => {
    backend.marketplace.getApplications.mockResolvedValue([{ ...application, eventId: event.id, bandId: "other-band" }]);
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await selectOnly("Open");
    expect(text()).toContain("Available gig");
  });

  it("opens gig details, applies to an available slot and isolates invitation actions to that gig", async () => {
    backend.marketplace.respondToInvitation.mockResolvedValue(undefined);
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await selectOnly("Open", "Invited");
    await open("Available gig");
    expect(text()).toContain("Live music");
    expect(text()).toContain("Invited gig");
    expect(renderer?.root.findAllByProps({ title: "Back to gigs" })).toHaveLength(0);
    await press("Apply");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Add message (optional)" })).toBeDefined();
    await open("Invited gig");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Available gig" }).props.accessibilityState.expanded).toBe(false);
    expect(text()).not.toContain("awaiting your response");
    expect(text()).not.toContain("Application status:");
    expect(text()).not.toContain("Invited:");
    expect(text()).not.toContain("Other gig note");
    expect(text()).not.toContain("Application note");
    await press("Accept");
    expect(backend.marketplace.respondToInvitation).toHaveBeenCalledWith("invited-app", "accept");
    expect(onMarketplaceChanged).toHaveBeenCalled();
  });

  it("reports an invitation failure if the card is collapsed while the response is pending", async () => {
    let reject: ((reason: Error) => void) | undefined;
    backend.marketplace.respondToInvitation.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await open("Invited gig");
    await press("Accept");
    await open("Invited gig");
    await act(async () => { reject?.(new Error("Connection lost")); });
    expect(onMutationError).toHaveBeenCalledWith(expect.stringContaining("Connection lost"));
    expect(onMarketplaceChanged).toHaveBeenCalledOnce();
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Invited gig" }).props.accessibilityState.expanded).toBe(false);
  });

  it("refreshes the feed to pick up changes made by another account", async () => {
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    backend.marketplace.getApplications.mockResolvedValue([{ ...application, status: "invited", invitation: invitation(application.id, application.eventId) }]);
    const list = renderer?.root.findAllByType("ScrollView").find((node) => node.props.refreshControl);
    await act(async () => { list?.props.refreshControl.props.onRefresh(); });
    expect(text()).toContain("Applied gig");
    await open("Applied gig");
    expect(renderer?.root.findByProps({ title: "Accept" })).toBeDefined();
  });

  it("reflects application, invitation and booking transitions after refresh", async () => {
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await selectOnly("Applied");
    expect(text()).toContain("Applied gig");
    backend.marketplace.getApplications.mockResolvedValue([{ ...application, status: "invited", invitation: invitation(application.id, application.eventId), invitedAt: event.startsAt }]);
    await act(async () => { renderer?.update(<BandGigsScreen {...props()} refreshVersion={1} />); });
    expect(text()).not.toContain("Applied gig");
    await press("Invited");
    expect(text()).toContain("Applied gig");
    backend.marketplace.getApplications.mockResolvedValue([{ ...application, status: "accepted" }]);
    backend.marketplace.getBookingHistory.mockResolvedValue([{ ...booking, eventId: "applied" }]);
    await act(async () => { renderer?.update(<BandGigsScreen {...props()} refreshVersion={2} />); });
    await press("Applied");
    await press("Invited");
    await press("Confirmed");
    expect(text()).toContain("Applied gig");
    backend.marketplace.getEvents.mockResolvedValue([{ ...event, id: "applied", title: "Applied gig", status: "completed" }]);
    await act(async () => { renderer?.update(<BandGigsScreen {...props()} refreshVersion={3} />); });
    expect(text()).not.toContain("Applied gig");
    await press("Completed");
    expect(text()).toContain("Applied gig");
  });

  it("reports load errors and retries without showing stale account data", async () => {
    backend.marketplace.getEvents.mockRejectedValueOnce(new Error("Events offline"));
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    expect(text()).toContain("Events offline");
    await press("Retry gigs");
    expect(text()).toContain("Available gig");
    backend.marketplace.getEvents.mockReturnValue(new Promise(() => {}));
    await act(async () => { renderer?.update(<BandGigsScreen {...props()} account={{ ...band, id: "other-band" }} />); });
    expect(text()).not.toContain("Applied gig");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Loading gigs" })).toBeDefined();
  });
});
