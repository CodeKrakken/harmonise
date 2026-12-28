import React, { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createBasicProfile } from "../backend/components/profileStore/profileStore";
import type { ConfirmedBooking, LiveEvent, LocalAccount, VenueBookingRequest } from "../shared.types";
import type { createNativeBackend } from "./backend";
import { BookingHistoryScreen } from "./BookingHistoryScreen";

vi.mock("@react-navigation/native", () => ({ useIsFocused: () => true }));
vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ActivityIndicator: "ActivityIndicator", Button: "Button", RefreshControl: "RefreshControl",
  ScrollView: ({ children, refreshControl }: { children: React.ReactNode; refreshControl?: React.ReactNode }) =>
    React.createElement("ScrollView", null, refreshControl, children),
  Text: "Text", View: "View", StyleSheet: { create: (styles: object) => styles },
}));

const band: LocalAccount = { id: "band", username: "Band", email: "band@example.test", accountType: "band" };
const promoter: LocalAccount = { id: "promoter", username: "Promoter", email: "promoter@example.test", accountType: "promoter" };
const venue: LocalAccount = { id: "venue", username: "Venue", email: "venue@example.test", accountType: "venue" };
const booking: ConfirmedBooking = {
  id: "booking", applicationId: "application", eventId: "event", eventTitle: "Booked title",
  slotId: "slot", slotTitle: "Booked slot", promoterId: promoter.id, bandId: band.id,
  bandName: "Booked band", venueId: venue.id, startsAt: "2030-07-01T18:00:00Z",
  financialTerms: { type: "fixed_fee", amountPence: 5000 }, status: "cancelled",
  confirmedAt: "2029-01-01T12:00:00Z",
};
const event: LiveEvent = {
  id: "event", promoterId: promoter.id, title: "Current title", description: "Music",
  startsAt: "2031-07-01T18:00:00Z", location: "Current location", ticketPricePence: 0,
  capacity: 100, status: "cancelled", cancelledAt: "2029-02-01T12:00:00Z",
  statusBeforeCancellation: "open", slots: [{
    id: "slot", title: "Current slot", genre: "Jazz", startTime: "19:30", durationMinutes: 45,
    status: "filled", financialTerms: { type: "fixed_fee", amountPence: 5000 },
  }],
};
const request: VenueBookingRequest = {
  id: "request", eventId: "event", eventTitle: "Venue event", venueId: venue.id,
  promoterId: promoter.id, promoterName: "Booked promoter", status: "cancelled",
  statusBeforeCancellation: "accepted", requestedAt: "2029-01-01T12:00:00Z",
  respondedAt: "2029-01-02T12:00:00Z",
};
type Backend = ReturnType<typeof createNativeBackend>;
const backend = {
  getProfileById: vi.fn<Backend["getProfileById"]>(),
  marketplace: {
    getBookingHistory: vi.fn<Backend["marketplace"]["getBookingHistory"]>(),
    getVenueRequests: vi.fn<Backend["marketplace"]["getVenueRequests"]>(),
    getEvents: vi.fn<Backend["marketplace"]["getEvents"]>(),
  },
};
let renderer: ReactTestRenderer | undefined;
beforeAll(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); });
beforeEach(() => {
  vi.resetAllMocks();
  backend.marketplace.getBookingHistory.mockResolvedValue([booking]);
  backend.marketplace.getVenueRequests.mockResolvedValue([request]);
  backend.marketplace.getEvents.mockResolvedValue([event]);
  backend.getProfileById.mockImplementation(async (id) => {
    const found = [band, promoter, venue].find((item) => item.id === id);
    return found ? createBasicProfile(found) : undefined;
  });
});
afterEach(async () => {
  if (renderer) await act(async () => { renderer?.unmount(); });
  renderer = undefined;
});
async function render(account: LocalAccount | undefined = band) {
  await act(async () => { renderer = create(<BookingHistoryScreen account={account} backend={backend} />); });
}
function content() { return JSON.stringify(renderer?.toJSON()); }

describe("native booking history", () => {
  it.each([band, promoter, venue])("shows only the $accountType account's history and cancellation details", async (account) => {
    backend.marketplace.getBookingHistory.mockResolvedValue([booking, { ...booking, id: "other",
      eventTitle: "Private booking", bandId: "other-band", promoterId: "other-promoter", venueId: "other-venue" }]);
    backend.marketplace.getVenueRequests.mockResolvedValue([request, { ...request, id: "other",
      eventTitle: "Private request", promoterId: "other-promoter", venueId: "other-venue" }]);
    await render(account);
    expect(content()).toContain("Booked title");
    expect(content()).toContain("Booking status: ");
    expect(content()).toContain("cancelled");
    expect(content()).not.toContain("Booked slot");
    expect(content()).not.toContain("Jazz");
    expect(content()).toContain("Booked event date");
    expect(content()).toContain("19:00, Monday 01/07/30");
    expect(content()).toContain("Current event date and location");
    expect(content()).toContain("19:00, Tuesday 01/07/31");
    expect(content()).toContain("Current location");
    expect(content()).toContain("19:30 - 20:15");
    expect(content()).toContain("Event cancelled:");
    expect(content()).toContain("12:00, Thursday 01/02/29");
    expect(content()).toContain("Cancellation reason and booking cancellation time are not available");
    expect(content()).not.toContain("Private booking");
    expect(content()).not.toContain("Private request");
    if (account.accountType !== "band") {
      expect(content()).toContain("Venue event");
      expect(content()).toContain("Status before cancellation: ");
      expect(content()).toContain("accepted");
      expect(content()).toContain("12:00, Monday 01/01/29");
      expect(content()).toContain("12:00, Tuesday 02/01/29");
    } else {
      expect(backend.marketplace.getVenueRequests).not.toHaveBeenCalled();
    }
  });

  it("distinguishes confirmed and completed event bookings without changing snapshot status", async () => {
    backend.marketplace.getBookingHistory.mockResolvedValue([{ ...booking, status: "confirmed" }]);
    backend.marketplace.getEvents.mockResolvedValue([{ ...event, status: "completed",
      cancelledAt: undefined, statusBeforeCancellation: undefined }]);
    await render();
    expect(content()).toContain("completed (event status)");
    backend.marketplace.getEvents.mockResolvedValue([{ ...event, status: "open",
      cancelledAt: undefined, statusBeforeCancellation: undefined }]);
    await act(async () => { renderer?.root.findByType("RefreshControl").props.onRefresh(); });
    expect(content()).toContain("confirmed");
    expect(content()).not.toContain("completed (event status)");
  });

  it("handles missing event and counterpart details without inventing cancellation information", async () => {
    backend.marketplace.getEvents.mockResolvedValue([]);
    backend.getProfileById.mockResolvedValue(undefined);
    await render();
    expect(content()).toContain("completion status cannot be determined");
    expect(content()).toContain("Profile unavailable");
    expect(content()).not.toContain("Event cancelled:");
  });

  it("shows loading, empty, retry and refresh states", async () => {
    let resolve: ((items: ConfirmedBooking[]) => void) | undefined;
    backend.marketplace.getBookingHistory.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    await render();
    expect(renderer?.root.findByProps({ accessibilityLabel: "Loading booking history" })).toBeDefined();
    await act(async () => { resolve?.([]); });
    expect(content()).toContain("No booking history");
    backend.marketplace.getBookingHistory.mockRejectedValueOnce(new Error("Network failed"));
    await act(async () => { renderer?.root.findByType("RefreshControl").props.onRefresh(); });
    expect(content()).toContain("Network failed");
    await act(async () => { renderer?.root.findByProps({ title: "Retry booking history" }).props.onPress(); });
    expect(content()).toContain("Booked title");
  });

  it("does not display stale history after an account switch", async () => {
    let resolve: ((items: ConfirmedBooking[]) => void) | undefined;
    backend.marketplace.getBookingHistory.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    await render();
    backend.marketplace.getBookingHistory.mockResolvedValue([]);
    backend.marketplace.getVenueRequests.mockResolvedValue([]);
    await act(async () => { renderer?.update(<BookingHistoryScreen account={venue} backend={backend} />); });
    await act(async () => { resolve?.([booking]); });
    expect(content()).not.toContain("Booked title");
    expect(content()).toContain("No booking history");
  });
});
