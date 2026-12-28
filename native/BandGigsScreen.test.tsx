import React, { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createBasicProfile } from "../backend/components/profileStore/profileStore";
import type { ConfirmedBooking, GigApplication, LiveEvent, LocalAccount, Profile } from "../shared.types";
import { BandGigsScreen } from "./BandGigsScreen";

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
    { ...event, id: "confirmed", title: "Confirmed gig", slots: [{ ...event.slots[0], status: "filled" }] },
    { ...event, id: "completed", title: "Completed gig", status: "completed" },
    { ...event, id: "other", title: "Another band's gig", status: "completed" },
  ]);
  backend.marketplace.getApplications.mockResolvedValue([
    { ...application, message: "Other gig note" },
    { ...application, id: "invited-app", eventId: "invited", status: "invited", invitedAt: event.startsAt },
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
    for (const value of ["Available gig", "Applied gig", "Invited gig", "Confirmed gig", "Completed gig",
      "Promoter", "Venue", "London", "awaiting promoter response", "awaiting your response"]) {
      expect(text()).toContain(value);
    }
    expect(renderer?.root.findAllByType("Text").some((node) => node.children.join("") === "Booking confirmed")).toBe(true);
    expect(text()).not.toContain("Another band's gig");
    expect(text()).not.toContain("unread");
    expect(text()).not.toContain("hidden");
  });

  it.each([
    ["Available", "Available gig", "Confirmed gig"], ["Applied", "Applied gig", "Invited gig"],
    ["Invitations", "Invited gig", "Applied gig"], ["Confirmed", "Confirmed gig", "Completed gig"],
    ["Completed", "Completed gig", "Confirmed gig"],
  ])("filters %s gigs in place", async (filter, included, excluded) => {
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await press(filter);
    expect(text()).toContain(included);
    expect(text()).not.toContain(excluded);
    expect(renderer?.root.findByProps({ title: filter }).props.accessibilityState.selected).toBe(true);
  });

  it.each(["pending", "invited", "accepted", "declined", "cancelled"] as const)(
    "excludes a gig from Available after the band has applied, including %s applications", async (status) => {
      backend.marketplace.getEvents.mockResolvedValue([{
        ...event, slots: [event.slots[0], { ...event.slots[0], id: "another-slot" }],
      }]);
      backend.marketplace.getApplications.mockResolvedValue([]);
      backend.marketplace.getBookingHistory.mockResolvedValue([]);
      await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
      await press("Available");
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
    await press("Available");
    expect(text()).toContain("Available gig");
  });

  it("opens gig details, applies to an available slot and isolates invitation actions to that gig", async () => {
    backend.marketplace.respondToInvitation.mockResolvedValue(undefined);
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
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
    await press("Invitations");
    expect(text()).toContain("Applied gig");
    expect(text()).toContain("awaiting your response");
  });

  it("reflects application, invitation and booking transitions after refresh", async () => {
    await act(async () => { renderer = create(<BandGigsScreen {...props()} />); });
    await press("Applied");
    expect(text()).toContain("Applied gig");
    backend.marketplace.getApplications.mockResolvedValue([{ ...application, status: "invited", invitedAt: event.startsAt }]);
    await act(async () => { renderer?.update(<BandGigsScreen {...props()} refreshVersion={1} />); });
    expect(text()).not.toContain("Applied gig");
    await press("Invitations");
    expect(text()).toContain("Applied gig");
    backend.marketplace.getApplications.mockResolvedValue([{ ...application, status: "accepted" }]);
    backend.marketplace.getBookingHistory.mockResolvedValue([{ ...booking, eventId: "applied" }]);
    await act(async () => { renderer?.update(<BandGigsScreen {...props()} refreshVersion={2} />); });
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
