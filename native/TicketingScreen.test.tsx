import React, { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { SharedTicketReservation, TicketInventory } from "../backend/hasura/ticketStore";
import type { ConfirmedBooking, LiveEvent, LocalAccount } from "../shared.types";
import type { createNativeBackend } from "./backend";
import { TicketingScreen } from "./TicketingScreen";

vi.mock("@react-navigation/native", () => ({ useIsFocused: () => true }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "request-id" }));
vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Button: "Button",
  ScrollView: "ScrollView",
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
  StyleSheet: { create: (styles: object) => styles },
}));

const promoter: LocalAccount = {
  id: "promoter", username: "Promoter", email: "promoter@example.test", accountType: "promoter",
};
const band: LocalAccount = { id: "band", username: "Band", email: "band@example.test", accountType: "band" };
const event: LiveEvent = {
  id: "event", promoterId: promoter.id, title: "Future show", description: "Live",
  startsAt: "2099-01-01T19:00:00Z", location: "London", ticketPricePence: 0, capacity: 100,
  status: "open", slots: [],
};
const inventory: TicketInventory[] = [{
  id: "ticket-type", eventId: event.id, name: "General", description: "Standing room",
  pricePence: 1200, quantity: 20, reservedQuantity: 3, remaining: 17,
}];
const receipt: SharedTicketReservation = {
  id: "reservation", eventId: event.id, ticketTypeId: "ticket-type", quantity: 2,
  unitPricePence: 1200, totalPence: 2400, createdAt: "2098-01-01T00:00:00Z",
  attendeeName: "Alice", attendeeEmail: "alice@example.test",
};
const booking: ConfirmedBooking = {
  id: "booking", applicationId: "application", eventId: event.id, eventTitle: event.title,
  slotId: "slot", slotTitle: "Opening", promoterId: promoter.id, bandId: band.id,
  bandName: band.username, startsAt: event.startsAt, financialTerms: { type: "no_guarantee" },
  status: "confirmed", confirmedAt: event.startsAt,
};
type Backend = Pick<ReturnType<typeof createNativeBackend>, "marketplace" | "ticketing">;
const backend: Backend = {
  marketplace: {
    getEvents: vi.fn<() => Promise<LiveEvent[]>>(),
    getConfirmedBookings: vi.fn<() => Promise<ConfirmedBooking[]>>(),
  },
  ticketing: {
    getInventory: vi.fn<() => Promise<TicketInventory[]>>(),
    getReservations: vi.fn<() => Promise<SharedTicketReservation[]>>(),
    getGrants: vi.fn<() => Promise<{ eventId: string; profileId: string; active: boolean }[]>>(),
    setAccess: vi.fn<() => Promise<void>>(),
    createType: vi.fn<() => Promise<void>>(),
    reserve: vi.fn<() => Promise<{ id: string }>>(),
  },
};
let renderer: ReactTestRenderer | undefined;

beforeAll(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); });
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(backend.marketplace.getEvents).mockResolvedValue([event]);
  vi.mocked(backend.marketplace.getConfirmedBookings).mockResolvedValue([]);
  vi.mocked(backend.ticketing.getInventory).mockResolvedValue(inventory);
  vi.mocked(backend.ticketing.getReservations).mockResolvedValue([receipt]);
  vi.mocked(backend.ticketing.getGrants).mockResolvedValue([]);
  vi.mocked(backend.ticketing.setAccess).mockResolvedValue(undefined);
  vi.mocked(backend.ticketing.createType).mockResolvedValue(undefined);
  vi.mocked(backend.ticketing.reserve).mockResolvedValue({ id: "reservation" });
});
afterEach(async () => {
  if (renderer) await act(async () => { renderer?.unmount(); });
  renderer = undefined;
});

async function renderScreen(account?: LocalAccount, eventId?: string): Promise<void> {
  await act(async () => { renderer = create(
    <TicketingScreen account={account} backend={backend} eventId={eventId} />,
  ); });
}
function content(): string { return JSON.stringify(renderer?.toJSON()); }
async function enter(label: string, value: string): Promise<void> {
  await act(async () => {
    renderer?.root.findByProps({ accessibilityLabel: label }).props.onChangeText(value);
  });
}
async function press(title: string): Promise<void> {
  await act(async () => { renderer?.root.findByProps({ title }).props.onPress(); });
}

describe("native ticketing", () => {
  it("shows availability and lets an attendee reserve tickets without fetching private orders", async () => {
    await renderScreen(band, event.id);
    expect(content()).toContain("General");
    expect(content()).toContain("17 remaining");
    expect(content()).toContain("No payment is collected");
    expect(backend.ticketing.getReservations).not.toHaveBeenCalled();

    await enter("Name", "Alice");
    await enter("Email", "alice@example.test");
    await enter("Number of tickets", "2");
    await press("Reserve tickets");
    expect(backend.ticketing.reserve).toHaveBeenCalledWith(
      expect.any(String), inventory[0].id, 2, "Alice", "alice@example.test",
    );
    expect(content()).toContain("Reservation confirmed");
    expect(content()).toContain("reservation");
  });

  it("allows an event promoter to create ticket types and see attendee details", async () => {
    await renderScreen(promoter, event.id);
    expect(content()).toContain("Alice");
    expect(backend.ticketing.getReservations).toHaveBeenCalledWith(event.id);
    await enter("Ticket name", "Advance");
    await enter("Ticket description", "Early entry");
    await enter("Ticket price (£)", "10.29");
    await enter("Quantity available", "30");
    await press("Create ticket type");
    expect(backend.ticketing.createType).toHaveBeenCalledWith(
      expect.any(String), event.id, "Advance", 1029, 30, "Early entry",
    );
    expect(content()).toContain("Ticket type created");
  });

  it("does not fetch attendee information for a non-owner without an active grant", async () => {
    await renderScreen(band, event.id);
    expect(backend.ticketing.getReservations).not.toHaveBeenCalled();
    expect(content()).not.toContain("Alice");
    expect(content()).not.toContain("Create ticket type");
  });

  it("shows attendee information only with an active event grant", async () => {
    vi.mocked(backend.ticketing.getGrants).mockResolvedValueOnce([
      { eventId: event.id, profileId: band.id, active: true },
    ]);
    await renderScreen(band, event.id);
    expect(backend.ticketing.getReservations).toHaveBeenCalledWith(event.id);
    expect(content()).toContain("Alice");
    expect(content()).toContain("Create ticket type");
  });

  it("lets a promoter manage only their own events and keeps other event data unavailable", async () => {
    vi.mocked(backend.marketplace.getEvents).mockResolvedValue([
      event, { ...event, id: "another-event", promoterId: "another-promoter" },
    ]);
    await renderScreen(promoter);
    expect(backend.ticketing.getInventory).toHaveBeenCalledWith(event.id);
    expect(backend.ticketing.getInventory).not.toHaveBeenCalledWith("another-event");
    expect(content()).toContain("Future show");
  });

  it("allows an event owner to grant ticket access to a confirmed participant", async () => {
    vi.mocked(backend.marketplace.getConfirmedBookings).mockResolvedValue([booking]);
    await renderScreen(promoter, event.id);
    await press("Grant ticketing access to Band");
    expect(backend.ticketing.setAccess).toHaveBeenCalledWith(event.id, band.id, true);
    expect(content()).toContain("Ticketing access updated");
  });

  it("validates quantities and prevents duplicate reservations", async () => {
    await renderScreen(band, event.id);
    await enter("Name", "Alice");
    await enter("Email", "bad-email");
    await enter("Number of tickets", "0");
    await press("Reserve tickets");
    expect(backend.ticketing.reserve).not.toHaveBeenCalled();
    expect(content()).toContain("Enter a valid email address");
    await enter("Email", "alice@example.test");
    await enter("Number of tickets", "99");
    await press("Reserve tickets");
    expect(backend.ticketing.reserve).not.toHaveBeenCalled();
    expect(content()).toContain("available quantity");
  });

  it("shows sold-out and empty states and refreshes ticket information", async () => {
    vi.mocked(backend.ticketing.getInventory).mockResolvedValueOnce([])
      .mockResolvedValue([{ ...inventory[0], remaining: 0, reservedQuantity: inventory[0].quantity }]);
    await renderScreen(band, event.id);
    expect(content()).toContain("No ticket types are available");
    await press("Refresh tickets");
    expect(content()).toContain("Sold out");
    expect(content()).not.toContain("Reserve tickets");
  });

  it("surfaces load and mutation errors with retry", async () => {
    vi.mocked(backend.ticketing.getInventory).mockRejectedValueOnce(new Error("Ticket service unavailable"));
    await renderScreen(band, event.id);
    expect(content()).toContain("Ticket service unavailable");
    await press("Retry tickets");
    expect(content()).toContain("General");
    vi.mocked(backend.ticketing.reserve).mockRejectedValueOnce(new Error("Reservation unavailable"));
    await enter("Name", "Alice");
    await enter("Email", "alice@example.test");
    await enter("Number of tickets", "1");
    await press("Reserve tickets");
    expect(content()).toContain("Reservation unavailable");
    const requestId = vi.mocked(backend.ticketing.reserve).mock.calls[0][0];
    await press("Retry reservation");
    expect(backend.ticketing.reserve).toHaveBeenCalledTimes(2);
    expect(backend.ticketing.reserve.mock.calls[1][0]).toBe(requestId);
  });

  it("discards old account results after the signed-in account changes", async () => {
    let finish: ((rows: TicketInventory[]) => void) | undefined;
    vi.mocked(backend.ticketing.getInventory).mockReturnValueOnce(
      new Promise((resolve) => { finish = resolve; }),
    );
    await renderScreen(band, event.id);
    await act(async () => { renderer?.update(
      <TicketingScreen account={promoter} backend={backend} eventId={event.id} />,
    ); });
    await act(async () => { finish?.(inventory); });
    expect(content()).toContain("General");
    expect(content()).toContain("Promoter ticket management");
  });
});
