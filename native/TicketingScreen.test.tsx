import React, { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { SharedTicketReservation, TicketInventory } from "../backend/hasura/ticketStore";
import type { ConfirmedBooking, LiveEvent, LocalAccount } from "../shared.types";
import type { createNativeBackend } from "./backend";
import { TicketingScreen } from "./TicketingScreen";
import { randomUUID } from "expo-crypto";

vi.mock("@react-navigation/native", () => ({ useIsFocused: () => true }));
vi.mock("expo-crypto", () => ({ randomUUID: vi.fn(() => "55555555-5555-4555-8555-555555555555") }));
const storage = vi.hoisted(() => ({
  values: new Map<string, string>(),
  getItem: vi.fn<(key: string) => Promise<string | null>>(),
  setItem: vi.fn<(key: string, value: string) => Promise<void>>(),
  removeItem: vi.fn<(key: string) => Promise<void>>(),
}));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: storage }));
vi.mock("react-native", () => ({
  Pressable: "Pressable",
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
    getRecoveryScope: vi.fn<() => Promise<string>>(),
    setAccess: vi.fn<() => Promise<void>>(),
    createType: vi.fn<() => Promise<void>>(),
    reserve: vi.fn<Backend["ticketing"]["reserve"]>(),
  },
};
let renderer: ReactTestRenderer | undefined;

beforeAll(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); });
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(randomUUID).mockReturnValue("55555555-5555-4555-8555-555555555555");
  storage.values.clear();
  storage.getItem.mockImplementation(async (key) => storage.values.get(key) ?? null);
  storage.setItem.mockImplementation(async (key, value) => { storage.values.set(key, value); });
  storage.removeItem.mockImplementation(async (key) => { storage.values.delete(key); });
  vi.mocked(backend.marketplace.getEvents).mockResolvedValue([event]);
  vi.mocked(backend.marketplace.getConfirmedBookings).mockResolvedValue([]);
  vi.mocked(backend.ticketing.getInventory).mockResolvedValue(inventory);
  vi.mocked(backend.ticketing.getReservations).mockResolvedValue([receipt]);
  vi.mocked(backend.ticketing.getGrants).mockResolvedValue([]);
  vi.mocked(backend.ticketing.getRecoveryScope).mockResolvedValue("backend-scope");
  vi.mocked(backend.ticketing.setAccess).mockResolvedValue(undefined);
  vi.mocked(backend.ticketing.createType).mockResolvedValue(undefined);
  vi.mocked(backend.ticketing.reserve).mockImplementation(async (id) => ({ id }));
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
    expect(content()).toContain("19:00, Thursday 01/01/99");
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

  it("rejects incomplete or out-of-range ticket types without sending a request", async () => {
    await renderScreen(promoter, event.id);
    await press("Create ticket type");
    expect(content()).toContain("Enter a ticket name.");
    await enter("Ticket name", "Advance");
    await enter("Ticket price (£)", "1.999");
    await press("Create ticket type");
    expect(content()).toContain("Enter a valid ticket price in pounds.");
    await enter("Ticket price (£)", "21474836.48");
    await press("Create ticket type");
    expect(content()).toContain("Enter a valid ticket price in pounds.");
    await enter("Ticket price (£)", "10");
    for (const quantity of ["0", "1.5", "2147483648"]) {
      await enter("Quantity available", quantity);
      await press("Create ticket type");
      expect(content()).toContain("Enter a positive whole-number ticket quantity.");
    }
    expect(backend.ticketing.createType).not.toHaveBeenCalled();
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

  it("reports failed access revocation and reloads the grant state", async () => {
    vi.mocked(backend.marketplace.getConfirmedBookings).mockResolvedValue([booking]);
    vi.mocked(backend.ticketing.getGrants).mockResolvedValue([
      { eventId: event.id, profileId: band.id, active: true },
    ]);
    vi.mocked(backend.ticketing.setAccess).mockRejectedValueOnce(new Error("Access update failed"));
    await renderScreen(promoter, event.id);
    await press("Revoke ticketing access from Band");
    expect(backend.ticketing.setAccess).toHaveBeenCalledWith(event.id, band.id, false);
    expect(content()).toContain("Access update failed");
    expect(content()).toContain("Refresh before retrying.");
    expect(backend.ticketing.getGrants).toHaveBeenCalledTimes(2);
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

  it("keeps an uncertain reservation retryable when the last tickets sell out", async () => {
    vi.mocked(backend.ticketing.getInventory).mockResolvedValueOnce(inventory)
      .mockResolvedValue([{ ...inventory[0], remaining: 0, reservedQuantity: inventory[0].quantity }]);
    vi.mocked(backend.ticketing.reserve).mockRejectedValueOnce(new Error("Connection lost"));
    await renderScreen(band, event.id);
    await enter("Name", "Alice");
    await enter("Email", "alice@example.test");
    await press("Reserve tickets");
    expect(content()).toContain("Sold out");
    expect(content()).toContain("Reservation reference: 55555555-5555-4555-8555-555555555555");
    await press("Retry reservation");
    expect(backend.ticketing.reserve).toHaveBeenLastCalledWith(
      "55555555-5555-4555-8555-555555555555", inventory[0].id, 1, "Alice", "alice@example.test",
    );
  });

  it("blocks new requests for other ticket types while a reservation is uncertain", async () => {
    vi.mocked(backend.ticketing.getInventory).mockResolvedValue([
      inventory[0], { ...inventory[0], id: "another-type", name: "Other" },
    ]);
    vi.mocked(backend.ticketing.reserve).mockRejectedValueOnce(new Error("Connection lost"));
    await renderScreen(band, event.id);
    await act(async () => {
      renderer?.root.findAllByProps({ accessibilityLabel: "Name" })[0].props.onChangeText("Alice");
      renderer?.root.findAllByProps({ accessibilityLabel: "Email" })[0].props.onChangeText("alice@example.test");
    });
    await act(async () => {
      renderer?.root.findAllByProps({ title: "Reserve tickets" })[0].props.onPress();
    });
    expect(renderer?.root.findAllByProps({ title: "Reserve tickets" })).toHaveLength(0);
    expect(content()).toContain("Reservation reference: 55555555-5555-4555-8555-555555555555");
  });

  it("preserves only the uncertain reference across a screen restart and blocks duplicate requests", async () => {
    vi.mocked(backend.ticketing.reserve).mockRejectedValueOnce(new Error("Connection lost"));
    await renderScreen(band, event.id);
    await enter("Name", "Alice");
    await enter("Email", "alice@example.test");
    await press("Reserve tickets");
    expect([...storage.values.values()]).toEqual(["55555555-5555-4555-8555-555555555555"]);
    await act(async () => { renderer?.unmount(); });
    renderer = undefined;
    await renderScreen(band, event.id);
    expect(content()).toContain("55555555-5555-4555-8555-555555555555");
    expect(content()).toContain("contact the organiser");
    expect(content()).not.toContain("Reserve tickets");
    await press("Clear reference after checking with the organiser");
    expect(content()).toContain("Reserve tickets");
  });

  it("allows an uncertain reference to be cleared only with a duplicate warning", async () => {
    vi.mocked(backend.ticketing.reserve).mockRejectedValueOnce(new Error("Connection lost"));
    await renderScreen(band, event.id);
    await enter("Name", "Alice");
    await enter("Email", "alice@example.test");
    await press("Reserve tickets");
    expect(content()).toContain("Clearing the reference does not cancel the reservation");
    await press("Clear reference after checking with the organiser");
    expect(storage.values.size).toBe(0);
    expect(content()).toContain("Reserve tickets");
  });

  it("does not submit a reservation when its recovery reference cannot be stored", async () => {
    storage.setItem.mockRejectedValueOnce(new Error("Storage unavailable"));
    await renderScreen(band, event.id);
    await enter("Name", "Alice");
    await enter("Email", "alice@example.test");
    await press("Reserve tickets");
    expect(backend.ticketing.reserve).not.toHaveBeenCalled();
    expect(content()).toContain("Storage unavailable");
    expect(content()).toContain("reservation was not sent");
  });

  it("keeps the original retry accessible when the event is no longer listed", async () => {
    vi.mocked(backend.ticketing.reserve).mockRejectedValueOnce(new Error("Connection lost"));
    await renderScreen(band, event.id);
    vi.mocked(backend.marketplace.getEvents).mockResolvedValue([]);
    await enter("Name", "Alice");
    await enter("Email", "alice@example.test");
    await press("Reserve tickets");
    expect(content()).toContain("No events have tickets available");
    await press("Retry reservation");
    expect(backend.ticketing.reserve).toHaveBeenCalledTimes(2);
  });

  it("blocks reservations when recovery cannot be read", async () => {
    storage.getItem.mockRejectedValueOnce(new Error("Storage unavailable"));
    await renderScreen(band, event.id);
    expect(content()).toContain("Storage unavailable");
    expect(content()).not.toContain("Reserve tickets");
    await press("Retry recovery storage");
    expect(content()).toContain("Reserve tickets");
  });

  it("retains a successful reservation reference until the attendee acknowledges it", async () => {
    await renderScreen(band, event.id);
    await enter("Name", "Alice");
    await enter("Email", "alice@example.test");
    await press("Reserve tickets");
    expect(storage.values.size).toBe(1);
    expect(content()).not.toContain("Reserve tickets");
    await press("I saved my reservation reference");
    expect(storage.values.size).toBe(0);
    expect(content()).toContain("Reserve tickets");
  });

  it("keeps the reference if the attendee cannot clear it", async () => {
    storage.removeItem.mockRejectedValueOnce(new Error("Storage unavailable"));
    await renderScreen(band, event.id);
    await enter("Name", "Alice");
    await enter("Email", "alice@example.test");
    await press("Reserve tickets");
    await press("I saved my reservation reference");
    expect(content()).toContain("Could not clear the reservation reference");
    expect(content()).not.toContain("Reserve tickets");
    expect(storage.values.size).toBe(1);
    await press("I saved my reservation reference");
    expect(storage.values.size).toBe(0);
    expect(content()).toContain("Reserve tickets");
  });

  it("does not share unresolved references between accounts", async () => {
    vi.mocked(backend.ticketing.reserve).mockRejectedValueOnce(new Error("Connection lost"));
    await renderScreen(band, event.id);
    await enter("Name", "Alice");
    await enter("Email", "alice@example.test");
    await press("Reserve tickets");
    const anotherBand = { ...band, id: "another-band" };
    await act(async () => { renderer?.update(
      <TicketingScreen account={anotherBand} backend={backend} eventId={event.id} />,
    ); });
    expect(content()).not.toContain("Reservation reference:");
    expect(content()).toContain("Reserve tickets");
    expect(storage.values.size).toBe(1);
  });

  it("does not send competing requests from two open screens for the same event", async () => {
    let finish: ((result: { id: string }) => void) | undefined;
    vi.mocked(randomUUID).mockReturnValueOnce("55555555-5555-4555-8555-555555555555")
      .mockReturnValueOnce("66666666-6666-4666-8666-666666666666");
    vi.mocked(backend.ticketing.reserve).mockImplementation(() =>
      new Promise((resolve) => { finish = resolve; }));
    await act(async () => { renderer = create(<>
      <TicketingScreen account={band} backend={backend} eventId={event.id} />
      <TicketingScreen account={band} backend={backend} eventId={event.id} />
    </>); });
    await act(async () => {
      for (const input of renderer?.root.findAllByProps({ accessibilityLabel: "Name" }) ?? []) {
        input.props.onChangeText("Alice");
      }
      for (const input of renderer?.root.findAllByProps({ accessibilityLabel: "Email" }) ?? []) {
        input.props.onChangeText("alice@example.test");
      }
    });
    await act(async () => {
      for (const button of renderer?.root.findAllByProps({ title: "Reserve tickets" }) ?? []) {
        button.props.onPress();
      }
    });
    expect(backend.ticketing.reserve).toHaveBeenCalledTimes(1);
    await act(async () => { finish?.({ id: "reservation" }); });
  });

  it("keeps the recovery reference if the screen closes before the response arrives", async () => {
    let finish: ((result: { id: string }) => void) | undefined;
    vi.mocked(backend.ticketing.reserve).mockImplementation(() =>
      new Promise((resolve) => { finish = resolve; }));
    await renderScreen(band, event.id);
    await enter("Name", "Alice");
    await enter("Email", "alice@example.test");
    await press("Reserve tickets");
    await act(async () => { renderer?.unmount(); });
    renderer = undefined;
    await act(async () => { finish?.({ id: "reservation" }); });
    expect(storage.values.size).toBe(1);
    await renderScreen(band, event.id);
    expect(content()).toContain("contact the organiser");
    expect(content()).not.toContain("Reserve tickets");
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
