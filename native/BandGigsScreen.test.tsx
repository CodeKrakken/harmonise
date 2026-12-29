import React, { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createBasicProfile } from "../backend/components/profileStore/profileStore";
import type { ConfirmedBooking, GigApplication, LiveEvent, LocalAccount, Profile, Reputation } from "../shared.types";
import { BandGigsScreen } from "./BandGigsScreen";
import { Button, colors, themeStyles } from "./theme";

const navigation = vi.hoisted(() => ({ focused: true }));
vi.mock("@react-navigation/native", () => ({ useIsFocused: () => navigation.focused }));
vi.mock("react-native", () => ({
  Pressable: "Pressable", ActivityIndicator: "ActivityIndicator", ScrollView: "ScrollView", Image: "Image",
  RefreshControl: "RefreshControl", Text: "Text", View: "View", BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  StyleSheet: { create: (styles: object) => styles },
}));

const band: LocalAccount = { id: "band", username: "Band", email: "band@example.test", accountType: "band" };
const promoter: LocalAccount = { id: "promoter", username: "Promoter", email: "promoter@example.test", accountType: "promoter" };
const venue: LocalAccount = { id: "venue", username: "Venue", email: "venue@example.test", accountType: "venue" };
const event: LiveEvent = {
  id: "available", promoterId: promoter.id, venueId: venue.id, title: "Available gig", description: "Live music",
  startsAt: "2030-07-01T18:00:00Z", location: "London", ticketPricePence: 0, capacity: 100, status: "open",
  slots: [{ id: "slot", title: "hidden", genre: "hidden", startTime: "19:00", durationMinutes: 45,
    status: "available", financialTerms: { type: "fixed_fee", amountPence: 10000 } }],
};
const application: GigApplication = {
  id: "application", eventId: "applied", slotId: "slot", bandId: band.id, bandName: "Band",
  message: "Application note", status: "pending", createdAt: "2030-01-01T12:00:00Z",
};
const booking: ConfirmedBooking = {
  id: "booking", applicationId: "booking-application", eventId: "confirmed", eventTitle: "Confirmed gig",
  slotId: "slot", slotTitle: "hidden", promoterId: promoter.id, bandId: band.id, bandName: "Band",
  startsAt: event.startsAt, financialTerms: { type: "no_guarantee" }, status: "confirmed", confirmedAt: event.startsAt,
};
const backend = {
  getAllProfiles: vi.fn<() => Promise<Profile[]>>(),
  reviews: { getReputationFor: vi.fn<(id: string) => Promise<Reputation>>() },
  marketplace: {
    getEvents: vi.fn<() => Promise<LiveEvent[]>>(),
    getApplications: vi.fn<() => Promise<GigApplication[]>>(),
    getBookingHistory: vi.fn<() => Promise<ConfirmedBooking[]>>(),
    invite: vi.fn<(id: string) => Promise<void>>(),
    respondToInvitation: vi.fn<(id: string, response: "accept" | "decline") => Promise<void>>(),
  },
};
const onApply = vi.fn();
const onMarketplaceChanged = vi.fn();
const onMutationError = vi.fn();
const onViewBookings = vi.fn();
let renderer: ReactTestRenderer | undefined;

const props = () => ({ account: band, backend, onApply, onMarketplaceChanged, onMutationError, onViewBookings });
const text = () => renderer?.root.findAllByType("Text").map((node) => node.children.join("")).join("\n") ?? "";
async function press(title: string) { await act(async () => { renderer?.root.findByProps({ title }).props.onPress(); }); }
const filters = ["Open", "Applied", "Invited", "Declined", "Confirmed", "Completed", "Cancelled"];
async function selectOnly(...selected: string[]) {
  for (const filter of filters) if (!selected.includes(filter)) await press(filter);
}
async function open(title: string) {
  await act(async () => { renderer?.root.findByProps({ accessibilityLabel: `Open gig ${title}` }).props.onPress(); });
}

beforeAll(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); });
beforeEach(() => {
  vi.resetAllMocks();
  navigation.focused = true;
  backend.getAllProfiles.mockResolvedValue([createBasicProfile(promoter), createBasicProfile(venue)]);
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
    { ...application, id: "invited-app", eventId: "invited", status: "invited", invitedAt: event.startsAt },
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
    expect(text().split("\n")).toContain("£100");
    expect(text()).toContain("Other gig note");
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
      ...application, eventId: "invited", status: "invited",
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
    expect(text()).toContain("Invited: 19:00, Monday 01/07/30");
    expect(text()).not.toContain("Responded:");
    expect(text().split("\n")).toContain("£100");
    const accept = renderer?.root.findByProps({ title: "Accept" });
    const decline = renderer?.root.findByProps({ title: "Decline" });
    expect(accept?.parent).toBe(decline?.parent);
    expect(accept?.parent?.props.style).toMatchObject({ flexDirection: "row" });
    expect(accept?.props.style).toMatchObject({ flex: 1 });
    expect(decline?.props.style).toMatchObject({ flex: 1 });
  });

  it("shows terms beside a filter-sized Apply button for the first eligible slot", async () => {
    backend.marketplace.getEvents.mockResolvedValue([{ ...event, slots: [
      { ...event.slots[0], id: "filled", status: "filled" },
      { ...event.slots[0], id: "applied" },
      { ...event.slots[0], id: "eligible", startTime: "20:00",
        financialTerms: { type: "fixed_fee", amountPence: 25000 } },
      { ...event.slots[0], id: "later", financialTerms: { type: "fixed_fee", amountPence: 50000 } },
    ] }]);
    backend.marketplace.getApplications.mockResolvedValue([
      { ...application, eventId: event.id, slotId: "applied", bandId: "other-band" },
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
    expect(apply?.parent?.findAllByType("Text").some((node) => node.children.join("") === "£100")).toBe(true);
    expect(text()).not.toContain("19:00 - 19:45");
    await press("Apply");
    expect(onApply).toHaveBeenCalledWith(event.id, "applied");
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
      { ...application, id: "first-invite", eventId: event.id, status: "invited" },
      { ...application, id: "second-invite", eventId: event.id, slotId: "second", status: "invited" },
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
    const displayed = text().split("\n");
    const updates = [
      "Posted: date and time unavailable",
      "Applied: 12:00, Tuesday 01/01/30",
      "Application note",
      "Invited: 12:00, Wednesday 02/01/30",
      "Confirmed: 12:00, Thursday 03/01/30",
      "Cancelled: 12:00, Friday 04/01/30",
    ];
    expect(displayed.slice(-updates.length)).toEqual(updates);
    expect(displayed.filter((item) => item.startsWith("Confirmed:"))).toHaveLength(1);
    expect(text()).not.toContain("Private message");
    expect(renderer?.root.findAllByProps({ title: "View confirmed bookings" })).toHaveLength(0);
  });

  it("does not show the confirmed bookings button on an accepted gig", async () => {
    backend.marketplace.getEvents.mockResolvedValue([{ ...event, id: "confirmed", title: "Confirmed gig" }]);
    backend.marketplace.getApplications.mockResolvedValue([
      { ...application, eventId: "confirmed", status: "accepted", booking, invitedAt: event.startsAt },
    ]);
    backend.marketplace.getBookingHistory.mockResolvedValue([booking]);
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await open("Confirmed gig");
    expect(text()).toContain("Confirmed:");
    expect(renderer?.root.findAllByProps({ title: "View confirmed bookings" })).toHaveLength(0);
  });

  it("shows declined and unavailable cancellation times without inventing messages", async () => {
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
    expect(text()).toContain("Declined: 12:00, Thursday 03/01/30");
    expect(text()).toContain("Cancelled: date and time unavailable");
    expect(text()).not.toContain("Application note");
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
    expect(onApply).toHaveBeenCalledWith("available", "slot");
    await open("Invited gig");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Available gig" }).props.accessibilityState.expanded).toBe(false);
    expect(text()).not.toContain("awaiting your response");
    expect(text()).not.toContain("Application status:");
    expect(text()).toContain("Invited:");
    expect(text()).not.toContain("Other gig note");
    expect(text()).toContain("Application note");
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
    backend.marketplace.getApplications.mockResolvedValue([{ ...application, status: "invited" }]);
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
    backend.marketplace.getApplications.mockResolvedValue([{ ...application, status: "invited", invitedAt: event.startsAt }]);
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
