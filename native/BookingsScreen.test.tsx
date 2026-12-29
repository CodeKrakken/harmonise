import React, { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createBasicProfile } from "../backend/components/profileStore/profileStore";
import type { ConfirmedBooking, LiveEvent, LocalAccount } from "../shared.types";
import type { createNativeBackend } from "./backend";
import { BookingsScreen } from "./BookingsScreen";

const navigation = vi.hoisted(() => ({ focused: true }));
vi.mock("@react-navigation/native", () => ({ useIsFocused: () => navigation.focused }));
vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ActivityIndicator: "ActivityIndicator", Button: "Button", RefreshControl: "RefreshControl",
  ScrollView: ({ children, refreshControl }: { children: React.ReactNode; refreshControl?: React.ReactNode }) =>
    React.createElement("ScrollView", null, refreshControl, children),
  Text: "Text", View: "View",
  StyleSheet: { create: (styles: object) => styles },
}));

const band: LocalAccount = { id: "band-1", username: "Band", email: "band@example.test", accountType: "band" };
const promoter: LocalAccount = { id: "promoter-1", username: "Promoter", email: "promoter@example.test", accountType: "promoter" };
const venue: LocalAccount = { id: "venue-1", username: "Venue", email: "venue@example.test", accountType: "venue" };
const booking: ConfirmedBooking = {
  id: "booking-1", applicationId: "application-1", eventId: "event-1", eventTitle: "Original event title",
  slotId: "slot-1", slotTitle: "Original slot title", promoterId: promoter.id, bandId: band.id,
  bandName: "Original band name", startsAt: "2030-07-01T18:00:00Z",
  financialTerms: { type: "fixed_fee", amountPence: 12500 }, status: "confirmed",
  confirmedAt: "2029-01-01T12:00:00Z",
};
const event: LiveEvent = {
  id: booking.eventId, promoterId: promoter.id, title: "Current event title", description: "Music",
  startsAt: "2031-07-01T18:00:00Z", location: "London", ticketPricePence: 0, capacity: 100,
  status: "open", slots: [{
    id: booking.slotId, title: "Current slot title", genre: "Jazz", startTime: "19:30",
    durationMinutes: 45, status: "filled", financialTerms: { type: "fixed_fee", amountPence: 5000 },
  }],
};
const promoterProfile = { ...createBasicProfile(promoter), name: "Southside Music", location: "Manchester", genre: "Folk" };
const bandProfile = { ...createBasicProfile(band), name: "Current band profile", location: "Bristol", genre: "Soul" };
type Backend = ReturnType<typeof createNativeBackend>;
const backend = {
  marketplace: {
    getConfirmedBookings: vi.fn<Backend["marketplace"]["getConfirmedBookings"]>(),
    getEvents: vi.fn<Backend["marketplace"]["getEvents"]>(),
  },
  getProfileById: vi.fn<Backend["getProfileById"]>(),
};
let renderer: ReactTestRenderer | undefined;

beforeAll(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); });
beforeEach(() => {
  vi.resetAllMocks();
  navigation.focused = true;
  backend.marketplace.getConfirmedBookings.mockResolvedValue([booking]);
  backend.marketplace.getEvents.mockResolvedValue([event]);
  backend.getProfileById.mockImplementation(async (id) => id === band.id ? bandProfile : promoterProfile);
});
afterEach(async () => {
  if (renderer) await act(async () => { renderer?.unmount(); });
  renderer = undefined;
});

async function renderBookings(account: LocalAccount | undefined = band): Promise<void> {
  await act(async () => { renderer = create(<BookingsScreen account={account} backend={backend} />); });
}
function content(): string { return JSON.stringify(renderer?.toJSON()); }

describe("native confirmed bookings", () => {
  it("shows a band's booking snapshot, current slot details and promoter profile", async () => {
    await renderBookings();
    expect(content()).toContain("Original event title");
    expect(content()).not.toContain("Original slot title");
    expect(content()).not.toContain("Current slot title");
    expect(content()).not.toContain("Jazz");
    expect(content()).toContain("Folk");
    expect(content()).toContain("19:00, Monday 01/07/30");
    expect(content()).not.toContain("2031");
    expect(content()).toContain("19:30 - 20:15");
    expect(content()).toContain("London");
    expect(content()).toContain("Southside Music");
    expect(content()).toContain("Manchester");
    expect(content()).toContain("125.00");
    expect(content()).not.toContain("50.00");
    expect(content()).toContain("confirmed");
    expect(backend.getProfileById).toHaveBeenCalledWith(promoter.id);
    expect(backend.getProfileById).not.toHaveBeenCalledWith(band.id);
  });

  it("shows the band snapshot and current profile to the promoter", async () => {
    await renderBookings(promoter);
    expect(content()).toContain("Original band name");
    expect(content()).toContain("Current band profile");
    expect(content()).toContain("Bristol");
    expect(content()).toContain("Soul");
    expect(backend.getProfileById).toHaveBeenCalledWith(band.id);
    expect(backend.getProfileById).not.toHaveBeenCalledWith(promoter.id);
  });

  it("limits promoter bookings to the selected gig and hides stale results when it changes", async () => {
    const other = { ...booking, id: "booking-2", eventId: "event-2", eventTitle: "Other gig booking", bandId: "other-band" };
    backend.marketplace.getConfirmedBookings.mockResolvedValue([booking, other]);
    await act(async () => { renderer = create(<BookingsScreen account={promoter} backend={backend} eventId="event-1" />); });
    expect(content()).toContain("Original event title");
    expect(content()).not.toContain("Other gig booking");
    backend.marketplace.getConfirmedBookings.mockReturnValueOnce(new Promise(() => {}));
    await act(async () => { renderer?.update(<BookingsScreen account={promoter} backend={backend} eventId="event-2" />); });
    expect(content()).not.toContain("Original event title");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Loading bookings" })).toBeDefined();
  });

  it.each([band, promoter])("filters unrelated and cancelled bookings for $accountType", async (account) => {
    const unrelated = { ...booking, id: "other", eventTitle: "Private booking", bandId: "other-band", promoterId: "other-promoter" };
    const cancelled = { ...booking, id: "cancelled", eventTitle: "Cancelled booking", status: "cancelled" as const };
    backend.marketplace.getConfirmedBookings.mockResolvedValue([booking, unrelated, cancelled]);
    await renderBookings(account);
    expect(content()).toContain("Original event title");
    expect(content()).not.toContain("Private booking");
    expect(content()).not.toContain("Cancelled booking");
    expect(backend.getProfileById).toHaveBeenCalledTimes(1);
  });

  it("blocks venue access and waits for account loading", async () => {
    await renderBookings(venue);
    expect(content()).toContain("Only bands and promoters");
    expect(backend.marketplace.getConfirmedBookings).not.toHaveBeenCalled();
    await act(async () => { renderer?.update(<BookingsScreen account={undefined} backend={backend} />); });
    expect(renderer?.root.findByProps({ accessibilityLabel: "Loading account" })).toBeDefined();
    expect(backend.marketplace.getConfirmedBookings).not.toHaveBeenCalled();
  });

  it("shows loading and an empty state without fetching unrelated details", async () => {
    let resolve: ((bookings: ConfirmedBooking[]) => void) | undefined;
    backend.marketplace.getConfirmedBookings.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    await renderBookings();
    expect(renderer?.root.findByProps({ accessibilityLabel: "Loading bookings" })).toBeDefined();
    await act(async () => { resolve?.([]); });
    expect(content()).toContain("No confirmed bookings");
    expect(backend.marketplace.getEvents).not.toHaveBeenCalled();
    expect(backend.getProfileById).not.toHaveBeenCalled();
  });

  it("surfaces loading errors and retries", async () => {
    backend.getProfileById.mockRejectedValueOnce(new Error("Profile service unavailable"));
    await renderBookings();
    expect(content()).toContain("Profile service unavailable");
    await act(async () => { renderer?.root.findByProps({ title: "Retry bookings" }).props.onPress(); });
    expect(content()).toContain("Original event title");
  });

  it("reports missing event and profile details without losing the booking snapshot", async () => {
    backend.marketplace.getEvents.mockResolvedValue([]);
    backend.getProfileById.mockResolvedValue(undefined);
    await renderBookings();
    expect(content()).toContain("Original event title");
    expect(content()).not.toContain("Original slot title");
    expect(content()).toContain("Current event details unavailable");
    expect(content()).toContain("Promoter profile unavailable");
  });

  it("pulls to refresh and refetches when focus returns", async () => {
    await renderBookings();
    backend.marketplace.getConfirmedBookings.mockResolvedValue([{ ...booking, eventTitle: "Updated snapshot" }]);
    const refresh = renderer?.root.findByType("RefreshControl");
    await act(async () => { refresh?.props.onRefresh(); });
    expect(content()).toContain("Updated snapshot");
    expect(backend.marketplace.getConfirmedBookings).toHaveBeenCalledTimes(2);
    navigation.focused = false;
    await act(async () => { renderer?.update(<BookingsScreen account={band} backend={backend} />); });
    navigation.focused = true;
    await act(async () => { renderer?.update(<BookingsScreen account={band} backend={backend} />); });
    expect(backend.marketplace.getConfirmedBookings).toHaveBeenCalledTimes(3);
  });

  it("shows pull-to-refresh progress and stops it when the request fails", async () => {
    let reject: ((reason: Error) => void) | undefined;
    await renderBookings();
    backend.marketplace.getConfirmedBookings.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    await act(async () => { renderer?.root.findByType("RefreshControl").props.onRefresh(); });
    expect(renderer?.root.findByType("RefreshControl").props.refreshing).toBe(true);
    await act(async () => { reject?.(new Error("Refresh failed")); });
    expect(renderer?.root.findByType("RefreshControl").props.refreshing).toBe(false);
    expect(content()).toContain("Refresh failed");
  });

  it("does not display stale account data while a new account is loading", async () => {
    await renderBookings();
    backend.marketplace.getConfirmedBookings.mockReturnValueOnce(new Promise(() => {}));
    await act(async () => { renderer?.update(<BookingsScreen account={{ ...band, id: "other" }} backend={backend} />); });
    expect(content()).not.toContain("Original event title");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Loading bookings" })).toBeDefined();
  });

  it("ignores stale requests after refresh", async () => {
    let resolveOld: ((bookings: ConfirmedBooking[]) => void) | undefined;
    backend.marketplace.getConfirmedBookings.mockReturnValueOnce(new Promise((done) => { resolveOld = done; }));
    await renderBookings();
    await act(async () => { renderer?.root.findByType("RefreshControl").props.onRefresh(); });
    expect(content()).toContain("Original event title");
    await act(async () => { resolveOld?.([{ ...booking, eventTitle: "Stale booking" }]); });
    expect(content()).not.toContain("Stale booking");
    expect(content()).toContain("Original event title");
  });

  it("does not display a profile with the wrong identity or role", async () => {
    backend.getProfileById.mockResolvedValue({ ...promoterProfile, id: "different-promoter" });
    await renderBookings();
    expect(content()).toContain("Promoter profile unavailable");
    expect(content()).not.toContain("Southside Music");
    backend.getProfileById.mockResolvedValue({ ...bandProfile, id: promoter.id });
    await act(async () => { renderer?.root.findByType("RefreshControl").props.onRefresh(); });
    expect(content()).toContain("Promoter profile unavailable");
    expect(content()).not.toContain("Current band profile");
  });

  it("reloads when marketplace changes while bookings are focused", async () => {
    await act(async () => { renderer = create(<BookingsScreen account={band} backend={backend} refreshVersion={0} />); });
    backend.marketplace.getConfirmedBookings.mockResolvedValue([{ ...booking, eventTitle: "New booking" }]);
    await act(async () => { renderer?.update(<BookingsScreen account={band} backend={backend} refreshVersion={1} />); });
    expect(content()).toContain("New booking");
    expect(backend.marketplace.getConfirmedBookings).toHaveBeenCalledTimes(2);
  });
});
