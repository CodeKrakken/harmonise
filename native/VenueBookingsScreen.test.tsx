import React, { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createBasicProfile } from "../backend/components/profileStore/profileStore";
import type { LiveEvent, LocalAccount, VenueAvailability, VenueBookingRequest, VenueProfile } from "../shared.types";
import type { createNativeBackend } from "./backend";
import { VenueBookingsScreen } from "./VenueBookingsScreen";
import { themeStyles } from "./theme";

const navigation = vi.hoisted(() => ({ focused: true }));
vi.mock("@react-navigation/native", () => ({ useIsFocused: () => navigation.focused }));
vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ActivityIndicator: "ActivityIndicator", Button: "Button", RefreshControl: "RefreshControl",
  ScrollView: ({ children, refreshControl }: { children: React.ReactNode; refreshControl?: React.ReactNode }) =>
    React.createElement("ScrollView", null, refreshControl, children),
  Text: "Text", TextInput: "TextInput", View: "View",
  StyleSheet: { create: (styles: object) => styles },
}));

const venue: LocalAccount = { id: "venue", username: "Hall", email: "venue@example.test", accountType: "venue" };
const promoter: LocalAccount = { id: "promoter", username: "Promoter", email: "promoter@example.test", accountType: "promoter" };
const band: LocalAccount = { id: "band", username: "Band", email: "band@example.test", accountType: "band" };
const profile: VenueProfile = {
  ...createBasicProfile(venue), accountType: "venue", capacity: 200, address: "High Street",
  location: "London", description: "Live venue", facilities: ["Stage"],
};
const event: LiveEvent = {
  id: "event", promoterId: promoter.id, title: "Concert", description: "Live music",
  startsAt: "2030-07-01T18:00:00Z", location: "London", ticketPricePence: 0,
  capacity: 100, status: "open", slots: [],
};
const request: VenueBookingRequest = {
  id: "request", eventId: event.id, eventTitle: event.title, venueId: venue.id,
  promoterId: promoter.id, promoterName: "Promoter", status: "pending",
  requestedAt: "2029-01-01T12:00:00Z",
};
type Backend = ReturnType<typeof createNativeBackend>;
const backend = {
  getAllProfiles: vi.fn<Backend["getAllProfiles"]>(),
  marketplace: {
    getEvents: vi.fn<Backend["marketplace"]["getEvents"]>(),
    getVenueRequests: vi.fn<Backend["marketplace"]["getVenueRequests"]>(),
    getVenueAvailability: vi.fn<Backend["marketplace"]["getVenueAvailability"]>(),
    getVenueAvailabilities: vi.fn<Backend["marketplace"]["getVenueAvailabilities"]>(),
    saveVenueAvailability: vi.fn<Backend["marketplace"]["saveVenueAvailability"]>(),
    requestVenue: vi.fn<Backend["marketplace"]["requestVenue"]>(),
    respondToVenue: vi.fn<Backend["marketplace"]["respondToVenue"]>(),
  },
};
const changed = vi.fn();
const mutationError = vi.fn();
let renderer: ReactTestRenderer | undefined;

beforeAll(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); });
beforeEach(() => {
  vi.resetAllMocks();
  navigation.focused = true;
  backend.getAllProfiles.mockResolvedValue([profile]);
  backend.marketplace.getEvents.mockResolvedValue([event]);
  backend.marketplace.getVenueRequests.mockResolvedValue([request]);
  backend.marketplace.getVenueAvailability.mockResolvedValue({
    venueId: venue.id, calendarEnabled: true, availableDates: ["2030-07-01"],
  });
  backend.marketplace.getVenueAvailabilities.mockResolvedValue([{
    venueId: venue.id, calendarEnabled: true, availableDates: ["2030-07-01"],
  }]);
  backend.marketplace.saveVenueAvailability.mockResolvedValue();
  backend.marketplace.requestVenue.mockResolvedValue();
  backend.marketplace.respondToVenue.mockResolvedValue();
});
afterEach(async () => {
  if (renderer) await act(async () => { renderer?.unmount(); });
  renderer = undefined;
});

async function render(account: LocalAccount | undefined = venue) {
  await act(async () => { renderer = create(<VenueBookingsScreen account={account} backend={backend}
    onMarketplaceChanged={changed} onMutationError={mutationError} />); });
}
function content() { return JSON.stringify(renderer?.toJSON()); }
async function press(title: string) {
  await act(async () => { renderer?.root.findByProps({ title }).props.onPress(); });
}

describe("native venue bookings", () => {
  it("loads the venue calendar and only its own requests", async () => {
    backend.marketplace.getVenueRequests.mockResolvedValue([request, {
      ...request, id: "other", venueId: "other", eventTitle: "Private event",
    }]);
    await render();
    expect(content()).toContain("2030-07-01");
    expect(content()).toContain("Concert");
    expect(content()).toContain("London");
    expect(content()).toContain("19:00, Monday 01/07/30");
    expect(content()).toContain("12:00, Monday 01/01/29");
    expect(content()).toContain("pending");
    expect(content()).not.toContain("Private event");
    expect(backend.marketplace.getVenueAvailability).toHaveBeenCalledWith(venue.id);
    expect(backend.getAllProfiles).not.toHaveBeenCalled();
  });

  it("adds and removes dates and toggles the venue calendar", async () => {
    await render();
    await act(async () => { renderer?.root.findByProps({ accessibilityLabel: "Available date" }).props.onChangeText("2030-07-02"); });
    await press("Add available date");
    expect(backend.marketplace.saveVenueAvailability).toHaveBeenCalledWith(venue.id, true, ["2030-07-01", "2030-07-02"]);
    expect(renderer?.root.findByProps({ accessibilityLiveRegion: "polite" }).props.style).toEqual(themeStyles.success);
    await press("Remove 2030-07-01");
    expect(backend.marketplace.saveVenueAvailability).toHaveBeenCalledWith(venue.id, true, []);
    await press("Allow requests on any date");
    expect(backend.marketplace.saveVenueAvailability).toHaveBeenCalledWith(venue.id, false, ["2030-07-01"]);
    expect(changed).toHaveBeenCalledTimes(3);
  });

  it("does not submit duplicate dates", async () => {
    await render();
    await act(async () => { renderer?.root.findByProps({ accessibilityLabel: "Available date" }).props.onChangeText("2030-07-01"); });
    await press("Add available date");
    expect(content()).toContain("already listed");
    expect(renderer?.root.findByProps({ accessibilityLiveRegion: "polite" }).props.style).toEqual(themeStyles.error);
    expect(backend.marketplace.saveVenueAvailability).not.toHaveBeenCalled();
  });

  it.each(["accept", "reject"] as const)("responds to an own request and refreshes its status: %s", async (decision) => {
    backend.marketplace.respondToVenue.mockImplementation(async () => {
      backend.marketplace.getVenueRequests.mockResolvedValue([{ ...request, status: decision === "accept" ? "accepted" : "rejected" }]);
    });
    await render();
    await press(`${decision === "accept" ? "Accept" : "Reject"} request for Concert`);
    expect(backend.marketplace.respondToVenue).toHaveBeenCalledWith(request.id, decision);
    expect(content()).toContain(decision === "accept" ? "accepted" : "rejected");
    expect(renderer?.root.findAllByProps({ title: "Accept request for Concert" })).toHaveLength(0);
  });

  it("prevents a second venue mutation while the first is still pending", async () => {
    let finish: (() => void) | undefined;
    backend.marketplace.respondToVenue.mockReturnValueOnce(new Promise<void>((resolve) => {
      finish = resolve;
    }));
    await render();

    await press("Accept request for Concert");
    await press("Accept request for Concert");
    expect(backend.marketplace.respondToVenue).toHaveBeenCalledOnce();

    await act(async () => { finish?.(); });
    expect(content()).toContain("Venue request accepted.");
  });

  it("warns when request event details are not visible", async () => {
    backend.marketplace.getEvents.mockResolvedValue([]);
    await render();
    expect(content()).toContain("Check with the promoter before responding");
  });

  it("shows relevant venue profiles for a promoter and requests an available venue", async () => {
    backend.marketplace.getVenueRequests.mockResolvedValue([]);
    await render(promoter);
    expect(content()).toContain("Hall");
    expect(content()).toContain("High Street");
    expect(content()).toContain("Stage");
    await press("Request Hall for Concert");
    expect(backend.marketplace.requestVenue).toHaveBeenCalledWith(expect.any(String), event.id, venue.id);
    expect(changed).toHaveBeenCalledOnce();
  });

  it("hides unavailable venues, unrelated events and requests, and active event requests", async () => {
    backend.marketplace.getEvents.mockResolvedValue([event, { ...event, id: "other", promoterId: "other", title: "Private event" }]);
    backend.marketplace.getVenueRequests.mockResolvedValue([request, { ...request, id: "other", promoterId: "other", eventTitle: "Private request" }]);
    await render(promoter);
    expect(content()).not.toContain("Private event");
    expect(content()).not.toContain("Private request");
    expect(content()).toContain("active venue request");
    expect(renderer?.root.findAllByProps({ title: "Request Hall for Concert" })).toHaveLength(0);
    backend.marketplace.getVenueRequests.mockResolvedValue([]);
    backend.marketplace.getVenueAvailabilities.mockResolvedValue([{ venueId: venue.id, calendarEnabled: true, availableDates: [] }]);
    await act(async () => { renderer?.root.findByType("RefreshControl").props.onRefresh(); });
    expect(content()).toContain("No venues available for this date");
  });

  it("blocks bands and waits for account loading", async () => {
    await render(band);
    expect(content()).toContain("Only venues and promoters");
    expect(backend.marketplace.getVenueRequests).not.toHaveBeenCalled();
    await act(async () => { renderer?.update(<VenueBookingsScreen account={undefined} backend={backend}
      onMarketplaceChanged={changed} onMutationError={mutationError} />); });
    expect(renderer?.root.findByProps({ accessibilityLabel: "Loading account" })).toBeDefined();
  });

  it("shows loading, empty, errors, retries and pull-to-refresh", async () => {
    let resolve: ((value: VenueAvailability) => void) | undefined;
    backend.marketplace.getVenueRequests.mockResolvedValue([]);
    backend.marketplace.getVenueAvailability.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    await render();
    expect(renderer?.root.findByProps({ accessibilityLabel: "Loading venue bookings" })).toBeDefined();
    await act(async () => { resolve?.({ venueId: venue.id, calendarEnabled: false, availableDates: [] }); });
    expect(content()).toContain("No venue booking requests yet");
    backend.marketplace.getVenueRequests.mockRejectedValueOnce(new Error("Network unavailable"));
    await act(async () => { renderer?.root.findByType("RefreshControl").props.onRefresh(); });
    expect(content()).toContain("Network unavailable");
    await press("Retry venue bookings");
    expect(content()).toContain("No venue booking requests yet");
  });

  it("keeps actions locked until state is reloaded after an ambiguous failure", async () => {
    backend.marketplace.respondToVenue.mockRejectedValueOnce(new Error("Connection lost"));
    backend.marketplace.getVenueRequests.mockResolvedValueOnce([request]).mockRejectedValueOnce(new Error("Reload failed"));
    await render();
    await press("Accept request for Concert");
    expect(content()).toContain("Reload failed");
    expect(content()).toContain("may have succeeded");
    await press("Retry venue bookings");
    expect(renderer?.root.findByProps({ title: "Accept request for Concert" }).props.disabled).toBe(false);
    expect(backend.marketplace.respondToVenue).toHaveBeenCalledTimes(1);
  });

  it("hides stale data on account changes and ignores old asynchronous results", async () => {
    let resolve: ((value: VenueBookingRequest[]) => void) | undefined;
    backend.marketplace.getVenueRequests.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    await render();
    backend.marketplace.getVenueRequests.mockResolvedValue([]);
    await act(async () => { renderer?.update(<VenueBookingsScreen account={promoter} backend={backend}
      onMarketplaceChanged={changed} onMutationError={mutationError} />); });
    await act(async () => { resolve?.([{ ...request, eventTitle: "Stale request" }]); });
    expect(content()).not.toContain("Stale request");
  });

  it("does not report a previous account's mutation result after an account switch", async () => {
    let reject: ((reason: Error) => void) | undefined;
    backend.marketplace.respondToVenue.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    await render();
    await press("Accept request for Concert");
    await act(async () => { renderer?.unmount(); });
    renderer = undefined;
    await render(promoter);
    await act(async () => { reject?.(new Error("Old account failure")); });
    expect(content()).not.toContain("Old account failure");
    expect(mutationError).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
  });

  it("reports a failed mutation while its dashboard section is hidden and reloads on return", async () => {
    let reject: ((reason: Error) => void) | undefined;
    backend.marketplace.respondToVenue.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    await render();
    await press("Accept request for Concert");
    await act(async () => { renderer?.update(<VenueBookingsScreen account={venue} backend={backend} active={false}
      onMarketplaceChanged={changed} onMutationError={mutationError} />); });
    await act(async () => { reject?.(new Error("Connection lost")); });
    expect(mutationError).toHaveBeenCalledWith(expect.stringContaining("Connection lost"));
    expect(changed).toHaveBeenCalledOnce();
    expect(backend.marketplace.getVenueRequests).toHaveBeenCalledOnce();
    await act(async () => { renderer?.update(<VenueBookingsScreen account={venue} backend={backend}
      onMarketplaceChanged={changed} onMutationError={mutationError} />); });
    expect(backend.marketplace.getVenueRequests).toHaveBeenCalledTimes(2);
  });
});
