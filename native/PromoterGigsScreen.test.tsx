import React, { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createBasicProfile } from "../backend/components/profileStore/profileStore";
import type { ConfirmedBooking, GigApplication, LiveEvent, LocalAccount, Profile } from "../shared.types";
import { PromoterGigsScreen } from "./PromoterGigsScreen";

const navigation = vi.hoisted(() => ({ focused: true }));
vi.mock("@react-navigation/native", () => ({ useIsFocused: () => navigation.focused }));
vi.mock("react-native", () => ({
  Pressable: "Pressable", ActivityIndicator: "ActivityIndicator", RefreshControl: "RefreshControl",
  ScrollView: "ScrollView", Text: "Text", View: "View", StyleSheet: { create: (styles: object) => styles },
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
function content() { return (renderer?.root.findAllByType("Text") ?? []).map((node) => node.children.join("")).join("\n"); }

describe("promoter gig feed", () => {
  it("shows owned gig summaries and opens the selected gig or creation", async () => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    const card = renderer?.root.findByProps({ accessibilityLabel: "Manage gig Open gig" });
    const summary = (card?.findAllByType("Text") ?? []).map((node) => node.children.join("")).join("\n");
    for (const value of ["Open gig", "Monday 01/07/30", "The Venue, London", "PUBLISHED / ACTIVE",
      "Applications: 2 | Awaiting responses: 1", "Applications awaiting review: 1",
      "Headline: Confirmed Band", "Support: Unfilled"]) expect(summary).toContain(value);
    for (const value of ["Other promoter gig", "Private applicant", "Private band", "Other event band", "Other slot band"]) {
      expect(content()).not.toContain(value);
    }
    await act(async () => { card?.props.onPress(); });
    expect(onOpenGig).toHaveBeenCalledExactlyOnceWith(event.id);
    await press("Create event");
    expect(onCreate).toHaveBeenCalledOnce();
  });

  it.each([
    ["Draft", "Draft gig"], ["Published / active", "Open gig"],
    ["Completed", "Completed gig"], ["Cancelled", "Cancelled gig"],
  ] as const)("filters %s gigs", async (filter, title) => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await press(filter);
    expect(renderer?.root.findByProps({ title: filter }).props.accessibilityState.selected).toBe(true);
    expect(renderer?.root.findByProps({ accessibilityLabel: `Manage gig ${title}` })).toBeDefined();
    expect(renderer?.root.findAllByProps({ accessibilityRole: "button" })
      .filter((node) => String(node.props.accessibilityLabel).startsWith("Manage gig "))).toHaveLength(1);
    await press("All gigs");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Manage gig Open gig" })).toBeDefined();
    expect(renderer?.root.findByProps({ accessibilityLabel: "Manage gig Cancelled gig" })).toBeDefined();
  });

  it("does not fetch for non-promoters and reports event loading failures with retry", async () => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} account={{ ...promoter, accountType: "band" }} />); });
    expect(content()).toContain("Only promoters");
    expect(backend.marketplace.getEvents).not.toHaveBeenCalled();
    backend.marketplace.getEvents.mockRejectedValueOnce(new Error("Events unavailable"));
    await act(async () => { renderer?.update(<PromoterGigsScreen {...props()} />); });
    expect(content()).toContain("Events unavailable");
    await press("Retry gigs");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Manage gig Open gig" })).toBeDefined();
  });

  it("keeps owned gigs manageable without inventing counts when detail requests fail", async () => {
    backend.marketplace.getApplications.mockRejectedValueOnce(new Error("Applications offline"));
    backend.marketplace.getConfirmedBookings.mockRejectedValueOnce(new Error("Bookings offline"));
    backend.getAllProfiles.mockRejectedValueOnce(new Error("Profiles offline"));
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    const card = renderer?.root.findByProps({ accessibilityLabel: "Manage gig Open gig" });
    expect(content()).toContain("Applications offline");
    expect(content()).toContain("Bookings offline");
    expect(content()).toContain("Profiles offline");
    expect(content()).toContain("Applications unavailable");
    expect(content()).toContain("Headline: Confirmed band unavailable");
    expect(content()).toContain("Venue unavailable");
    expect(content()).not.toContain("Applications: 0");
    await act(async () => { card?.props.onPress(); });
    expect(onOpenGig).toHaveBeenCalledWith(event.id);
    await press("Retry gig details");
    expect(content()).toContain("Applications: 2 | Awaiting responses: 1");
    expect(content()).toContain("Headline: Confirmed Band");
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
