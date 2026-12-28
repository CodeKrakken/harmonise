import React, { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createBasicProfile } from "../backend/components/profileStore/profileStore";
import type { ConfirmedBooking, GigApplication, LiveEvent, LocalAccount, Profile } from "../shared.types";
import { BandGigsScreen } from "./BandGigsScreen";
import { Button, themeStyles } from "./theme";

const navigation = vi.hoisted(() => ({ focused: true }));
vi.mock("@react-navigation/native", () => ({ useIsFocused: () => navigation.focused }));
vi.mock("react-native", () => ({
  Pressable: "Pressable", ActivityIndicator: "ActivityIndicator", ScrollView: "ScrollView",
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
  it("shows relevant gigs, context and accurate response status without another band's history", async () => {
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    for (const filter of filters) {
      expect(renderer?.root.findByProps({ title: filter }).props.accessibilityState.selected).toBe(true);
    }
    for (const value of ["Available gig", "Applied gig", "Invited gig", "Declined gig", "Confirmed gig", "Completed gig",
      "Promoter", "Venue", "London", "awaiting promoter response", "awaiting your response"]) {
      expect(text()).toContain(value);
    }
    expect(renderer?.root.findAllByType("Text").some((node) => node.children.join("") === "Booking confirmed")).toBe(true);
    expect(text()).not.toContain("Another band's gig");
    expect(text()).not.toContain("unread");
    expect(text()).not.toContain("hidden");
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
    await press("Apply");
    expect(onApply).toHaveBeenCalledWith("available", "slot");
    await press("Back to gigs");
    await open("Invited gig");
    expect(text()).not.toContain("Application pending");
    expect(text()).not.toContain("Other gig note");
    expect(text()).toContain("Application note");
    await press("Accept invitation");
    expect(backend.marketplace.respondToInvitation).toHaveBeenCalledWith("invited-app", "accept");
    expect(onMarketplaceChanged).toHaveBeenCalled();
  });

  it("refreshes the feed to pick up changes made by another account", async () => {
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    backend.marketplace.getApplications.mockResolvedValue([{ ...application, status: "invited" }]);
    const list = renderer?.root.findAllByType("ScrollView").find((node) => node.props.refreshControl);
    await act(async () => { list?.props.refreshControl.props.onRefresh(); });
    expect(text()).toContain("Applied gig");
    expect(text()).toContain("awaiting your response");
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
