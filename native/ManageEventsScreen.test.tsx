import React, { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { ConfirmedBooking, LiveEvent, LocalAccount } from "../shared.types";
import type { createNativeBackend } from "./backend";
import { ManageEventsScreen } from "./ManageEventsScreen";
import { checkManualLocation } from "./locationService";
import { Button, colors } from "./theme";

vi.mock("@react-navigation/native", () => ({ useIsFocused: () => true }));
vi.mock("./locationService", async (importOriginal) => ({
  ...await importOriginal<typeof import("./locationService")>(),
  checkManualLocation: vi.fn(),
}));
vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ActivityIndicator: "ActivityIndicator", Button: "Button", ScrollView: "ScrollView",
  Text: "Text", TextInput: "TextInput", View: "View",
  StyleSheet: { create: (styles: object) => styles },
}));

const promoter: LocalAccount = {
  id: "promoter-1", username: "Promoter", email: "promoter@example.test", accountType: "promoter",
};
const event: LiveEvent = {
  id: "event-1", promoterId: promoter.id, title: "Existing event", description: "Live music",
  startsAt: "2030-07-01T18:00:00.000Z", location: "London", ticketPricePence: 1000,
  capacity: 100, status: "open", slots: [{
    id: "slot-1", startTime: "20:00",
    durationMinutes: 45, status: "available", financialTerms: { type: "fixed_fee", amountPence: 5000 },
  }],
};
const booking: ConfirmedBooking = {
  id: "booking", applicationId: "application", eventId: event.id, eventTitle: event.title,
  slotId: "slot-1", promoterId: promoter.id, bandId: "band",
  bandName: "Confirmed Band", startsAt: event.startsAt, financialTerms: event.slots[0].financialTerms,
  status: "confirmed", confirmedAt: event.startsAt,
};
const marketplace = {
  getEvents: vi.fn<() => Promise<LiveEvent[]>>(),
  getDrafts: vi.fn<ReturnType<typeof createNativeBackend>["marketplace"]["getDrafts"]>(),
  getConfirmedBookings: vi.fn<() => Promise<ConfirmedBooking[]>>(),
  publish: vi.fn<ReturnType<typeof createNativeBackend>["marketplace"]["publish"]>(),
  saveDraft: vi.fn<ReturnType<typeof createNativeBackend>["marketplace"]["saveDraft"]>(),
  publishDraft: vi.fn<ReturnType<typeof createNativeBackend>["marketplace"]["publishDraft"]>(),
  edit: vi.fn<(event: LiveEvent) => Promise<void>>(),
  cancel: vi.fn<(eventId: string) => Promise<void>>(),
};
const onEventChanged = vi.fn();
const onSaveFailed = vi.fn();
let renderer: ReactTestRenderer | undefined;

beforeAll(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); });
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(checkManualLocation).mockResolvedValue({ city: "Manchester", postcode: "M1 1AE", currencyCode: "GBP", currencySymbol: "£" });
  marketplace.getEvents.mockResolvedValue([event]);
  marketplace.getDrafts.mockResolvedValue([]);
  marketplace.getConfirmedBookings.mockResolvedValue([]);
  marketplace.publish.mockResolvedValue(undefined);
  marketplace.saveDraft.mockResolvedValue(undefined);
  marketplace.publishDraft.mockResolvedValue(undefined);
  marketplace.edit.mockResolvedValue(undefined);
  marketplace.cancel.mockResolvedValue(undefined);
});
afterEach(async () => {
  if (renderer) await act(async () => { renderer?.unmount(); });
  renderer = undefined;
});

async function render(account: LocalAccount = promoter): Promise<void> {
  await act(async () => {
    renderer = create(<ManageEventsScreen account={account} marketplace={marketplace}
      onEventChanged={onEventChanged} onSaveFailed={onSaveFailed} />);
  });
}
async function press(title: string): Promise<void> {
  await act(async () => { renderer?.root.findByProps({ title }).props.onPress(); });
}
async function pressOption(label: string): Promise<void> {
  const basis = /^Slot (\d+) (gross|net) ticket revenue$/.exec(label);
  if (basis) {
    const control = () => renderer!.root.findByProps({ accessibilityLabel: `Slot ${basis[1]} ticket revenue basis` });
    const desired = basis[2] === "gross" ? "Gross" : "Net";
    for (let i = 0; i < 2 && !control().props.accessibilityHint.startsWith(`${desired} selected`); i++) {
      await act(async () => { control().props.onPress(); });
    }
    expect(control().props.accessibilityHint).toContain(`${desired} selected`);
    return;
  }
  const option = renderer?.root.findAllByType(Button).find((button) => button.props.accessibilityLabel === label);
  expect(option).toBeDefined();
  await act(async () => { option?.props.onPress(); });
}
async function enter(label: string, value: string): Promise<void> {
  await act(async () => { renderer?.root.findByProps({ accessibilityLabel: label }).props.onChangeText(value); });
}
function content(): string { return JSON.stringify(renderer?.toJSON()); }

async function fillEvent(): Promise<void> {
  await enter("Event title", "New event");
  await enter("Description", "A night of music");
  await enter("London date and time (YYYY-MM-DD HH:MM)", "2030-07-01 19:00");
  await enter("City", "Manchester");
  await enter("Postcode", "M1 1AE");
  await enter("Ticket price", "12.50");
  await enter("Capacity", "200");
  if (!renderer!.root.findAllByProps({ accessibilityLabel: "Slot 1 start hour" }).length) await press("Add slot");
  await enter("Slot 1 start hour", "19");
  await enter("Slot 1 start minute", "30");
  await enter("Slot 1 duration (minutes)", "45");
  await enter("Slot 1 fixed fee (GBP)", "125.00");
}

describe("native promoter event management", () => {
  it("keeps the editor open without publishing when location validation fails", async () => {
    vi.mocked(checkManualLocation).mockRejectedValue(new Error("Location search is unavailable. Try again."));
    await render();
    await press("Create event");
    await fillEvent();
    await press("Publish event");
    expect(content()).toContain("Location search is unavailable");
    expect(marketplace.publish).not.toHaveBeenCalled();
    await press("Save draft");
    expect(marketplace.saveDraft).toHaveBeenCalledOnce();
  });

  it("unblocks the editor if the location lookup times out", async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(checkManualLocation).mockImplementation((_city, _postcode, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        }));
      await render();
      await press("Create event");
      await fillEvent();
      await press("Publish event");
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      expect(content()).toContain("Location check timed out");
      expect(marketplace.publish).not.toHaveBeenCalled();
      expect(renderer?.root.findByProps({ title: "Publish event" }).props.disabled).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects a manual city and postcode mismatch returned by the location API", async () => {
    vi.mocked(checkManualLocation).mockRejectedValue(new Error("The city and postcode do not match"));
    await render();
    await press("Create event");
    await fillEvent();
    await press("Publish event");
    expect(content()).toContain("city and postcode do not match");
    expect(marketplace.publish).not.toHaveBeenCalled();
  });

  it("saves the canonical city and postcode returned by the location API", async () => {
    vi.mocked(checkManualLocation).mockResolvedValue({
      city: "Manchester", postcode: "M1 1AE", currencyCode: "GBP", currencySymbol: "£",
    });
    await render();
    await press("Create event");
    await fillEvent();
    await press("Publish event");
    expect(marketplace.publish).toHaveBeenCalledWith(expect.objectContaining({
      location: "Manchester",
      locationDetails: expect.objectContaining({
        city: "Manchester", postcode: "M1 1AE", currencyCode: "GBP", currencySymbol: "£",
      }),
    }));
  });

  it("uses the currency returned for a manually entered city and postcode", async () => {
    vi.mocked(checkManualLocation).mockResolvedValue({
      city: "Manchester", postcode: "M1 1AE", currencyCode: "GBP", currencySymbol: "£",
    });
    await render();
    await press("Create event");
    await fillEvent();
    await press("Publish event");
    expect(marketplace.publish).toHaveBeenCalledWith(expect.objectContaining({
      ticketPricePence: 1250,
      locationDetails: {
        city: "Manchester", postcode: "M1 1AE", currencyCode: "GBP", currencySymbol: "£",
      },
      slots: [expect.objectContaining({
        financialTerms: { type: "fixed_fee", amountPence: 12500 },
      })],
    }));
  });

  it("publishes the selected venue and its city, postcode and currency", async () => {
    vi.useFakeTimers();
    const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
      new Response(JSON.stringify({ results: String(input).includes("/venues?")
        ? [{ id: "venue", name: "Belfast Stage", city: "Belfast", postcode: "BT1 5GS",
          currencyCode: "GBP", currencySymbol: "£" }] : [] }), { status: 200 }));
    try {
      await render();
      await press("Create event");
      await fillEvent();
      await enter("Venue", "Belfast");
      await act(async () => { await vi.advanceTimersByTimeAsync(300); });
      await press("Belfast Stage — Belfast, BT1 5GS");
      expect(renderer?.root.findByProps({ accessibilityLabel: "Ticket price" })).toBeDefined();
      expect(renderer?.root.findByProps({ accessibilityLabel: "Slot 1 fixed fee (GBP)" })).toBeDefined();
      const mutedCurrencySymbols = renderer?.root.findAllByType("Text").filter((node) =>
        node.props.children === "£" && node.props.style?.color === "#B3B3B3");
      expect(mutedCurrencySymbols).toHaveLength(2);
      await press("Publish event");
      expect(marketplace.publish).toHaveBeenCalledWith(expect.objectContaining({
        location: "Belfast Stage", locationDetails: { venueId: "venue", venueName: "Belfast Stage",
          city: "Belfast", postcode: "BT1 5GS", currencyCode: "GBP", currencySymbol: "£" },
      }));
    } finally {
      fetcher.mockRestore();
      vi.useRealTimers();
    }
  });

  it("opens only the selected owned event and links its workflows", async () => {
    const onViewApplications = vi.fn();
    const onViewBookings = vi.fn();
    marketplace.getEvents.mockResolvedValue([
      event, { ...event, id: "own-other", title: "Another owned gig" },
      { ...event, id: "private", title: "Private gig", promoterId: "other" },
    ]);
    await act(async () => {
      renderer = create(<ManageEventsScreen account={promoter} marketplace={marketplace} eventId={event.id}
        onEventChanged={onEventChanged} onSaveFailed={onSaveFailed}
        onViewApplications={onViewApplications} onViewBookings={onViewBookings} />);
    });
    expect(content()).toContain("Existing event");
    expect(content()).not.toContain("Another owned gig");
    expect(content()).not.toContain("Private gig");
    expect(renderer?.root.findAllByProps({ title: "Create event" })).toHaveLength(0);
    await press("Applications");
    await press("Invitations");
    await press("Confirmed bookings");
    expect(onViewApplications).toHaveBeenNthCalledWith(1, event.id, "all");
    expect(onViewApplications).toHaveBeenNthCalledWith(2, event.id, "invitations");
    expect(onViewBookings).toHaveBeenCalledExactlyOnceWith(event.id);
    await press("Edit Existing event");
    expect(content()).toContain("Edit event");
  });

  it("rejects a selected event owned by another promoter", async () => {
    marketplace.getEvents.mockResolvedValue([{ ...event, id: "private", title: "Private gig", promoterId: "other" }]);
    await act(async () => {
      renderer = create(<ManageEventsScreen account={promoter} marketplace={marketplace} eventId="private"
        onEventChanged={onEventChanged} onSaveFailed={onSaveFailed} onViewApplications={vi.fn()} onViewBookings={vi.fn()} />);
    });
    expect(content()).toContain("does not belong to your account");
    expect(content()).not.toContain("Private gig");
    expect(renderer?.root.findAllByProps({ title: "Applications" })).toHaveLength(0);
    expect(renderer?.root.findAllByProps({ title: "Confirmed bookings" })).toHaveLength(0);
  });

  it("opens the existing creation form from the feed", async () => {
    await act(async () => {
      renderer = create(<ManageEventsScreen account={promoter} marketplace={marketplace} startCreating
        onEventChanged={onEventChanged} onSaveFailed={onSaveFailed} />);
    });
    expect(renderer?.root.findByProps({ title: "Publish event" })).toBeDefined();
    expect(renderer?.root.findByProps({ accessibilityLabel: "Event title" })).toBeDefined();
  });

  it("requires confirmation and cancels only an owned open or draft event", async () => {
    marketplace.getEvents.mockResolvedValue([event, { ...event, id: "other", promoterId: "other", title: "Other" },
      { ...event, id: "completed", title: "Completed", status: "completed" },
      { ...event, id: "draft", title: "Draft", status: "draft" }]);
    await render();
    expect(renderer?.root.findAllByProps({ title: "Cancel event Other" })).toHaveLength(0);
    expect(renderer?.root.findAllByProps({ title: "Cancel event Completed" })).toHaveLength(0);
    expect(renderer?.root.findByProps({ title: "Cancel event Draft" })).toBeDefined();
    await press("Cancel event Existing event");
    expect(marketplace.cancel).not.toHaveBeenCalled();
    expect(content()).toContain("Are you sure? Bookings, applications and requests will also be cancelled.");
    await press("Keep event");
    expect(marketplace.cancel).not.toHaveBeenCalled();
    await press("Cancel event Existing event");
    marketplace.getEvents.mockResolvedValue([{ ...event, status: "cancelled" }]);
    await press("Confirm cancellation of Existing event");
    expect(marketplace.cancel).toHaveBeenCalledExactlyOnceWith(event.id);
    expect(content()).toContain("Event cancelled.");
    expect(content()).toContain("CANCELLED");
    expect(renderer?.root.findAllByProps({ title: "Cancel event Existing event" })).toHaveLength(0);
    expect(onEventChanged).toHaveBeenCalledOnce();
  });

  it("prevents duplicate submissions and stays locked after an ambiguous failure until a successful reload", async () => {
    let reject: ((reason: Error) => void) | undefined;
    marketplace.cancel.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    await render();
    await press("Cancel event Existing event");
    const confirm = renderer?.root.findByProps({ title: "Confirm cancellation of Existing event" });
    await act(async () => { confirm?.props.onPress(); confirm?.props.onPress(); });
    expect(marketplace.cancel).toHaveBeenCalledOnce();
    marketplace.getEvents.mockRejectedValueOnce(new Error("Reload failed"));
    await act(async () => { reject?.(new Error("Connection lost")); });
    expect(content()).toContain("may have succeeded");
    expect(content()).toContain("Reload failed");
    expect(renderer?.root.findByProps({ title: "Create event" }).props.disabled).toBe(true);
    await press("Retry loading events");
    expect(renderer?.root.findByProps({ title: "Cancel event Existing event" }).props.disabled).toBe(false);
    expect(onEventChanged).toHaveBeenCalledOnce();
  });

  it.each(["band", "venue"] as const)("blocks %s accounts without loading events", async (role) => {
    await render({ ...promoter, accountType: role });
    expect(content()).toContain("Only promoters can manage events.");
    expect(marketplace.getEvents).not.toHaveBeenCalled();
    expect(marketplace.getConfirmedBookings).not.toHaveBeenCalled();
    expect(renderer?.root.findAllByProps({ title: "Create event" })).toHaveLength(0);
    expect(marketplace.cancel).not.toHaveBeenCalled();
  });

  it("centres gig details and displays event and slot statuses", async () => {
    marketplace.getEvents.mockResolvedValue([event, { ...event, id: "cancelled", title: "Cancelled event", status: "cancelled" },
      { ...event, id: "draft", title: "Draft event", status: "draft" }]);
    await render();
    const texts = renderer?.root.findAllByType("Text") ?? [];
    for (const value of ["Existing event", "19:00, Monday 01/07/30", "London", "OPEN", "CANCELLED", "draft"]) {
      const text = texts.find((node) => node.children.join("") === value);
      expect(text?.props.style).toContainEqual({ textAlign: "center" });
    }
    expect(texts.find((node) => node.children.join("") === "OPEN")?.props.style)
      .toContainEqual({ color: "#7BD88F" });
    expect(texts.find((node) => node.children.join("") === "CANCELLED")?.props.style)
      .toContainEqual({ color: "#FF7777" });
    expect(content()).not.toContain("Manage events");
    expect(content()).not.toContain("Status: ");
    expect(content()).toContain("[TBC]");
    expect(content()).toContain("20:00 - 20:45");
    expect(marketplace.getConfirmedBookings).not.toHaveBeenCalled();
  });

  it("shows confirmed bands only for the matching owned filled slot", async () => {
    marketplace.getEvents.mockResolvedValue([{ ...event, slots: [
      { ...event.slots[0], status: "filled" },
      { ...event.slots[0], id: "missing", status: "filled" },
      { ...event.slots[0], id: "available", status: "available" },
    ] }]);
    marketplace.getConfirmedBookings.mockResolvedValue([
      { ...booking, id: "foreign", promoterId: "other", bandName: "Private Band" },
      { ...booking, id: "cancelled", status: "cancelled", bandName: "Cancelled Band" },
      { ...booking, id: "other-event", eventId: "other", bandName: "Other Event Band" },
      booking,
    ]);
    await render();
    expect(content()).toContain("Confirmed Band");
    expect(content()).toContain("Confirmed band unavailable.");
    expect(content()).toContain("[TBC]");
    expect(content()).not.toContain("Private Band");
    expect(content()).not.toContain("Cancelled Band");
    expect(content()).not.toContain("Other Event Band");
  });

  it("keeps gig actions available when confirmed bands fail to load and supports retry", async () => {
    marketplace.getEvents.mockResolvedValue([{ ...event, slots: [{ ...event.slots[0], status: "filled" }] }]);
    marketplace.getConfirmedBookings.mockRejectedValueOnce(new Error("Booking service unavailable"))
      .mockResolvedValueOnce([booking]);
    await render();
    expect(content()).toContain("Booking service unavailable");
    expect(content()).toContain("Confirmed band unavailable.");
    expect(renderer?.root.findByProps({ title: "Edit Existing event" })).toBeDefined();
    await press("Retry loading confirmed bands");
    expect(content()).toContain("Confirmed Band");
  });

  it("does not display a previous promoter's delayed bookings after an account switch", async () => {
    let resolve: ((bookings: ConfirmedBooking[]) => void) | undefined;
    const otherPromoter = { ...promoter, id: "other-promoter" };
    const filled = { ...event, slots: [{ ...event.slots[0], status: "filled" as const }] };
    marketplace.getEvents.mockResolvedValue([filled, { ...filled, id: "other-event", promoterId: otherPromoter.id }]);
    marketplace.getConfirmedBookings.mockReturnValueOnce(new Promise((done) => { resolve = done; }))
      .mockResolvedValueOnce([]);
    await render();
    expect(content()).toContain("Loading confirmed band...");
    await act(async () => { renderer?.update(<ManageEventsScreen account={otherPromoter} marketplace={marketplace}
      onEventChanged={onEventChanged} onSaveFailed={onSaveFailed} />); });
    await act(async () => { resolve?.([booking]); });
    expect(content()).not.toContain("Confirmed Band");
    expect(content()).toContain("Confirmed band unavailable.");
  });

  it("shows loading, errors, and only the promoter's own events", async () => {
    let resolve: ((events: LiveEvent[]) => void) | undefined;
    marketplace.getEvents.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    await render();
    expect(renderer?.root.findByProps({ accessibilityLabel: "Loading your events" })).toBeDefined();
    await act(async () => { resolve?.([event, { ...event, id: "other", promoterId: "other", title: "Other event" }]); });
    expect(content()).toContain("Existing event");
    expect(content()).not.toContain("Other event");
    expect(content()).not.toContain("Headliner");
    expect(content()).not.toContain("Jazz");

    await press("Edit Existing event");
    expect(content()).not.toContain("Headliner");
    expect(content()).not.toContain("Jazz");
    expect(renderer?.root.findAllByProps({ accessibilityLabel: "Slot 1 title" })).toHaveLength(0);
    expect(renderer?.root.findAllByProps({ accessibilityLabel: "Slot 1 genre" })).toHaveLength(0);
    marketplace.getEvents.mockRejectedValueOnce(new Error("Cannot load events"));
    await press("Cancel editing");
    expect(content()).toContain("Cannot load events");
    await press("Retry loading events");
    expect(content()).toContain("Existing event");
  });

  it("validates and publishes an event with multiple slots", async () => {
    await render();
    await press("Create event");
    await press("Publish event");
    expect(renderer?.root.findByProps({ testID: "required-date" }).props.style).toEqual({ color: colors.error });
    await fillEvent();
    await enter("Slot 1 start hour", "25");
    await press("Publish event");
    expect(content()).toContain("valid slot start time");
    expect(marketplace.publish).not.toHaveBeenCalled();
    await enter("Slot 1 start hour", "19");
    await press("Add slot");
    await enter("Slot 2 start hour", "20");
    await enter("Slot 2 start minute", "30");
    await enter("Slot 2 duration (minutes)", "60");
    await pressOption("Slot 2: Percentage ticket sales");
    await enter("Slot 2 percentage", "55");
    await pressOption("Slot 2 gross ticket revenue");
    await press("Publish event");
    expect(marketplace.publish).toHaveBeenCalledOnce();
    expect(marketplace.publish).toHaveBeenCalledWith(expect.objectContaining({
      promoterId: promoter.id, title: "New event", startsAt: "2030-07-01T18:00:00.000Z",
      ticketPricePence: 1250, capacity: 200,
      slots: [
        expect.objectContaining({ status: "available", financialTerms: { type: "fixed_fee", amountPence: 12500 } }),
        expect.objectContaining({ status: "available", financialTerms: { type: "percentage_ticket_revenue", percentage: 55, basis: "gross" } }),
      ],
    }));
    expect(onEventChanged).toHaveBeenCalledOnce();
    expect(content()).toContain("Event published.");
  });

  it("rejects malformed or missing numbers and daylight-saving gaps", async () => {
    await render();
    await press("Create event");
    await fillEvent();
    await enter("London date and time (YYYY-MM-DD HH:MM)", "2030-03-31 01:30");
    await press("Publish event");
    expect(content()).toContain("does not exist");
    await enter("London date and time (YYYY-MM-DD HH:MM)", "2030-07-01 19:00");
    await enter("Ticket price", "1.999");
    await press("Publish event");
    expect(content()).toContain("valid ticket price");
    await enter("Ticket price", "0");
    await enter("Slot 1 duration (minutes)", "0");
    await press("Publish event");
    expect(content()).toContain("Slot duration must be");
    await enter("Slot 1 duration (minutes)", "45");
    await enter("Event title", " ");
    await press("Publish event");
    expect(renderer?.root.findByProps({ testID: "required-title" }).props.style).toEqual({ color: colors.error });
    expect(marketplace.publish).not.toHaveBeenCalled();
  });

  it.each([
    ["Percentage ticket sales", "15.5", { type: "percentage_ticket_revenue", percentage: 15.5, basis: "gross" }],
    ["Fee plus percentage ticket sales", "20", { type: "guaranteed_minimum_plus_percentage", minimumPence: 5000, percentage: 20, basis: "gross" }],
  ])("publishes the %s financial arrangement", async (label, percentage, terms) => {
    await render();
    await press("Create event");
    await fillEvent();
    await pressOption(`Slot 1: ${label}`);
    if (percentage) await enter("Slot 1 percentage", percentage);
    if (label === "Fee plus percentage ticket sales") await enter("Slot 1 guaranteed minimum (GBP)", "50");
    await pressOption("Slot 1 gross ticket revenue");
    await press("Publish event");
    expect(marketplace.publish).toHaveBeenCalledWith(expect.objectContaining({
      slots: [expect.objectContaining({ financialTerms: terms })],
    }));
  });

  it("requires a percentage basis to publish but allows saving an incomplete draft", async () => {
    await render();
    await press("Create event");
    await fillEvent();
    await pressOption("Slot 1: Percentage ticket sales");
    await enter("Slot 1 percentage", "30");
    await press("Publish event");
    expect(renderer?.root.findByProps({ testID: "required-slot-0-basis" }).props.style).toEqual({ color: colors.error });
    expect(marketplace.publish).not.toHaveBeenCalled();
    await press("Save draft");
    expect(marketplace.saveDraft).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      slots: [expect.objectContaining({ basis: "", arrangement: "percentage_ticket_revenue" })],
    }));
  });

  it("rejects out-of-range slot percentages", async () => {
    await render();
    await press("Create event");
    await fillEvent();
    await pressOption("Slot 1: Percentage ticket sales");
    await enter("Slot 1 percentage", "101");
    await pressOption("Slot 1 gross ticket revenue");
    await press("Publish event");
    expect(content()).toContain("between 0 and 100");
    expect(marketplace.publish).not.toHaveBeenCalled();
  });

  it("requires a choice for ambiguous London times", async () => {
    await render();
    await press("Create event");
    await fillEvent();
    await enter("London date and time (YYYY-MM-DD HH:MM)", "2030-10-27 01:30");
    await press("Publish event");
    expect(content()).toContain("Choose an occurrence");
    const first = renderer?.root.findAllByType(Button).find((button) => button.props.title.startsWith("First occurrence"));
    const second = renderer?.root.findAllByType(Button).find((button) => button.props.title.startsWith("Second occurrence"));
    expect(first?.props.title).toBe("First occurrence (01:30, Sunday 27/10/30)");
    expect(second?.props.title).toBe("Second occurrence (01:30, Sunday 27/10/30)");
    await act(async () => { first?.props.onPress(); });
    expect(content()).toContain("First");
    expect(content()).toContain("01:30, Sunday 27/10/30");
    await act(async () => { second?.props.onPress(); });
    expect(content()).toContain("Second");
    await act(async () => { first?.props.onPress(); });
    await press("Publish event");
    expect(marketplace.publish).toHaveBeenCalledWith(expect.objectContaining({ startsAt: "2030-10-27T00:30:00.000Z" }));
  });

  it("edits event and slot details while preserving slot identities and statuses", async () => {
    const filled = { ...event.slots[0], id: "slot-2", title: "Booked", status: "filled" as const };
    const original = { ...event, slots: [...event.slots, filled] };
    marketplace.getEvents.mockResolvedValue([original]);
    await render();
    await press("Edit Existing event");
    await enter("Event title", "Updated event");
    await enter("Slot 1 fixed fee (GBP)", "75.00");
    await press("Save");
    expect(marketplace.edit).toHaveBeenCalledWith(expect.objectContaining({
      id: event.id, title: "Updated event", startsAt: event.startsAt,
      slots: [
        expect.objectContaining({ id: "slot-1", financialTerms: { type: "fixed_fee", amountPence: 7500 } }),
        expect.objectContaining({ id: "slot-2", status: "filled" }),
      ],
    }));
    expect(onEventChanged).toHaveBeenCalledOnce();
    expect(content()).toContain("Event updated.");
  });

  it("rejects stale edits without overwriting newer slots", async () => {
    marketplace.getEvents.mockResolvedValueOnce([event])
      .mockResolvedValueOnce([{ ...event, slots: [...event.slots, { ...event.slots[0], id: "new-slot" }] }]);
    await render();
    await press("Edit Existing event");
    await press("Save");
    expect(content()).toContain("This event changed");
    expect(marketplace.edit).not.toHaveBeenCalled();
  });

  it("shows saving and preserves the form when a save fails", async () => {
    let reject: ((reason: Error) => void) | undefined;
    marketplace.publish.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    await render();
    await press("Create event");
    await fillEvent();
    await press("Publish event");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Saving event" })).toBeDefined();
    expect(renderer?.root.findByProps({ title: "Publish event" }).props.disabled).toBe(true);
    await act(async () => { reject?.(new Error("Backend unavailable")); });
    expect(content()).toContain("Backend unavailable");
    expect(content()).toContain("check your events before retrying");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Event title" }).props.value).toBe("New event");
    expect(onEventChanged).not.toHaveBeenCalled();
  });

  it("notifies discovery if a save completes after leaving the screen", async () => {
    let resolve: (() => void) | undefined;
    marketplace.publish.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    await render();
    await press("Create event");
    await fillEvent();
    await press("Publish event");
    await act(async () => { renderer?.unmount(); });
    renderer = undefined;
    await act(async () => { resolve?.(); });
    expect(onEventChanged).toHaveBeenCalledOnce();
  });

  it("reports a save failure after leaving the screen", async () => {
    let reject: ((reason: Error) => void) | undefined;
    marketplace.publish.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    await render();
    await press("Create event");
    await fillEvent();
    await press("Publish event");
    await act(async () => { renderer?.unmount(); });
    renderer = undefined;
    await act(async () => { reject?.(new Error("Backend unavailable")); });
    expect(onSaveFailed).toHaveBeenCalledWith(expect.stringContaining("Backend unavailable"));
    expect(onEventChanged).not.toHaveBeenCalled();
  });

  it("reports a save failure while the dashboard section is hidden and preserves the draft", async () => {
    let reject: ((reason: Error) => void) | undefined;
    marketplace.publish.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    await render();
    await press("Create event");
    await fillEvent();
    await press("Publish event");
    await act(async () => { renderer?.update(<ManageEventsScreen account={promoter} marketplace={marketplace}
      onEventChanged={onEventChanged} onSaveFailed={onSaveFailed} active={false} />); });
    await act(async () => { reject?.(new Error("Backend unavailable")); });
    expect(onSaveFailed).toHaveBeenCalledWith(expect.stringContaining("Backend unavailable"));
    await act(async () => { renderer?.update(<ManageEventsScreen account={promoter} marketplace={marketplace}
      onEventChanged={onEventChanged} onSaveFailed={onSaveFailed} />); });
    expect(renderer?.root.findByProps({ accessibilityLabel: "Event title" }).props.value).toBe("New event");
    expect(content()).toContain("Backend unavailable");
  });
});
