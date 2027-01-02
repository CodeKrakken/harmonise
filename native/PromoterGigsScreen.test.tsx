import React, { act } from "react";
import { Animated } from "react-native";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createBasicProfile } from "../backend/components/profileStore/profileStore";
import type { ConfirmedBooking, GigApplication, GigDraft, GigDraftData, LiveEvent, LocalAccount, Profile } from "../shared.types";
import { PromoterGigsScreen } from "./PromoterGigsScreen";
import { checkManualLocation } from "./locationService";
import { Button, colors } from "./theme";

const navigation = vi.hoisted(() => ({ focused: true }));
vi.mock("@react-navigation/native", () => ({ useIsFocused: () => navigation.focused }));
vi.mock("./locationService", async (importOriginal) => ({
  ...await importOriginal<typeof import("./locationService")>(),
  checkManualLocation: vi.fn(),
}));
vi.mock("./EmptyGigTumbleweed", () => ({ EmptyGigTumbleweed: "EmptyGigTumbleweed" }));
vi.mock("react-native", () => ({
  Pressable: "Pressable", ActivityIndicator: "ActivityIndicator", RefreshControl: "RefreshControl",
  ScrollView: "ScrollView", Text: "Text", TextInput: "TextInput", View: "View", StyleSheet: { create: (styles: object) => styles },
  Animated: {
    View: "AnimatedView",
    Value: class {
      interpolate(config: object) { return config; }
      setValue() {}
      stopAnimation() {}
    },
    timing: vi.fn(() => ({ start: vi.fn() })),
  },
  PanResponder: { create: (handlers: object) => ({ panHandlers: handlers }) },
}));

const promoter: LocalAccount = { id: "promoter", username: "Promoter", email: "promoter@example.test", accountType: "promoter" };
const venue: LocalAccount = { id: "venue", username: "The Venue", email: "venue@example.test", accountType: "venue" };
const event: LiveEvent = {
  id: "open", promoterId: promoter.id, title: "Open gig", description: "Music", startsAt: "2030-07-01T18:00:00Z",
  location: "London", venueId: venue.id, ticketPricePence: 0, capacity: 100, status: "open",
  slots: [
    { id: "filled", startTime: "19:00", durationMinutes: 45,
      status: "filled", financialTerms: { type: "no_guarantee" } },
    { id: "free", startTime: "20:00", durationMinutes: 45,
      status: "available", financialTerms: { type: "no_guarantee" } },
  ],
};
const application: GigApplication = {
  id: "application", eventId: event.id, bandId: "band", bandName: "Band",
  message: "", status: "pending", createdAt: "2030-01-01T12:00:00Z",
};
const invitation = (id: string) => ({
  id, eventId: event.id, slotId: "free", offeredTerms: event.slots[1].financialTerms,
});
const booking: ConfirmedBooking = {
  id: "booking", applicationId: "accepted", eventId: event.id, eventTitle: event.title,
  slotId: "filled", promoterId: promoter.id, bandId: "confirmed-band",
  bandName: "Confirmed Band", startsAt: event.startsAt, financialTerms: { type: "no_guarantee" },
  status: "confirmed", confirmedAt: event.startsAt,
};
const backend = {
  getAllProfiles: vi.fn<() => Promise<Profile[]>>(),
  marketplace: {
    getEvents: vi.fn<() => Promise<LiveEvent[]>>(),
    getDrafts: vi.fn<() => Promise<GigDraft[]>>(),
    getApplications: vi.fn<() => Promise<GigApplication[]>>(),
    getConfirmedBookings: vi.fn<() => Promise<ConfirmedBooking[]>>(),
    publish: vi.fn<(event: LiveEvent) => Promise<void>>(),
    edit: vi.fn<(event: LiveEvent) => Promise<void>>(),
    saveDraft: vi.fn<(id: string, data: GigDraftData) => Promise<void>>(),
    publishDraft: vi.fn<(event: LiveEvent) => Promise<void>>(),
    cancel: vi.fn<(eventId: string) => Promise<void>>(),
    inviteToSlot: vi.fn<(applicationId: string, slotId: string, terms: unknown) => Promise<void>>(),
    respondToInvitation: vi.fn<(id: string, response: "accept" | "decline") => Promise<void>>(),
  },
};
const onMarketplaceChanged = vi.fn();
const onMutationError = vi.fn();
const props = () => ({ account: promoter, backend, onMarketplaceChanged, onMutationError });
let renderer: ReactTestRenderer | undefined;

beforeAll(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); });
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(checkManualLocation).mockImplementation(async (city, postcode) => ({
    match: "suggested", city, postcode, currencyCode: "GBP", currencySymbol: "£",
  }));
  navigation.focused = true;
  backend.getAllProfiles.mockResolvedValue([createBasicProfile(venue)]);
  backend.marketplace.getEvents.mockResolvedValue([
    event, { ...event, id: "draft", title: "Draft gig", status: "draft" },
    { ...event, id: "completed", title: "Completed gig", status: "completed" },
    { ...event, id: "cancelled", title: "Cancelled gig", status: "cancelled" },
    { ...event, id: "private", title: "Other promoter gig", promoterId: "other" },
  ]);
  backend.marketplace.getApplications.mockResolvedValue([
    application, { ...application, id: "invited", status: "invited", invitation: invitation("invited") },
    { ...application, id: "other-app", eventId: "private", bandName: "Private applicant" },
  ]);
  backend.marketplace.getDrafts.mockResolvedValue([]);
  backend.marketplace.getConfirmedBookings.mockResolvedValue([
    booking, { ...booking, id: "private", promoterId: "other", bandName: "Private band" },
    { ...booking, id: "other-event", eventId: "private", bandName: "Other event band" },
    { ...booking, id: "other-slot", slotId: "other", bandName: "Other slot band" },
  ]);
  backend.marketplace.publish.mockResolvedValue(undefined);
  backend.marketplace.edit.mockResolvedValue(undefined);
  backend.marketplace.saveDraft.mockResolvedValue(undefined);
  backend.marketplace.publishDraft.mockResolvedValue(undefined);
  backend.marketplace.cancel.mockResolvedValue(undefined);
  backend.marketplace.inviteToSlot.mockResolvedValue(undefined);
});
afterEach(async () => { if (renderer) await act(async () => { renderer?.unmount(); }); renderer = undefined; });
async function press(title: string) { await act(async () => { renderer?.root.findByProps({ title }).props.onPress(); }); }
async function pressOption(label: string) {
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
async function enter(label: string, value: string) {
  await act(async () => { renderer?.root.findByProps({ accessibilityLabel: label }).props.onChangeText(value); });
}
async function fillEvent() {
  await enter("Event title", "New event");
  await enter("Description", "A night of music");
  await enter("Event day (London time)", "01");
  await enter("Event month (London time)", "07");
  await enter("Event year (London time)", "30");
  await enter("Event hour (London time)", "19");
  await enter("Event minute (London time)", "00");
  await enter("City", "Manchester");
  await enter("Postcode", "M1 1AE");
  await enter("Ticket price", "12");
  await enter("Capacity", "200");
  if (!renderer!.root.findAllByProps({ accessibilityLabel: "Slot 1 start hour" }).length) await press("Add slot");
  await enter("Slot 1 start hour", "19");
  await enter("Slot 1 start minute", "30");
  await enter("Slot 1 duration (minutes)", "45");
  await enter("Slot 1 fixed fee (GBP)", "125");
}
function content() {
  return (renderer?.root.findAllByType("Text") ?? []).filter((node) => {
    let parent = node.parent;
    while (parent) {
      if (parent.props.accessibilityElementsHidden) return false;
      parent = parent.parent;
    }
    return true;
  }).map((node) => node.children.join("")).join("\n");
}
async function open(title: string) {
  await act(async () => { renderer?.root.findByProps({ accessibilityLabel: `Open gig ${title}` }).props.onPress(); });
}
async function swipe(dx: number) {
  const faces = renderer?.root.findByProps({ testID: "gig-card-faces" });
  await act(async () => { faces?.props.onPanResponderRelease(null, { dx, dy: 0 }); });
}
const filters = ["Draft", "Published", "Cancelled", "Completed"];

describe("promoter gig feed", () => {
  it("starts a gig without slots and uses the requested action colours", async () => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    const edit = renderer!.root.findByProps({ title: "Edit" }).findByType("Pressable");
    expect(edit.props.style[1]).toMatchObject({ backgroundColor: colors.amberButton, borderColor: colors.amberButtonBorder });
    expect(renderer!.root.findByProps({ title: "Cancel" }).props.color).toBe(colors.primary);
    await press("New gig");
    expect(renderer!.root.findAllByProps({ accessibilityLabel: "Slot 1 start hour" })).toHaveLength(0);
    expect(renderer!.root.findByProps({ title: "Save draft" }).props.color).toBe(colors.amberButton);
    await press("Add slot");
    expect(renderer!.root.findByProps({ accessibilityLabel: "Slot 1 start hour" })).toBeDefined();
  });

  it("offers an accessible gross/net switch without selecting terms implicitly", async () => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await press("New gig");
    await press("Add slot");
    await pressOption("Slot 1: Percentage ticket sales");
    const basis = () => renderer!.root.findByProps({ accessibilityLabel: "Slot 1 ticket revenue basis" });
    expect(basis().props.accessibilityRole).toBe("switch");
    expect(basis().props.accessibilityHint).toContain("not selected");
    await act(async () => { basis().props.onPress(); });
    expect(basis().props.accessibilityHint).toContain("Gross");
    await act(async () => { basis().props.onPress(); });
    expect(basis().props.accessibilityHint).toContain("Net");
  });

  it("saves a draft without slots and requires an added slot before publication", async () => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await press("New gig");
    for (const [label, value] of Object.entries({
      "Event title": "Example", "Description": "Music", "Event day (London time)": "01",
      "Event month (London time)": "07", "Event year (London time)": "30",
      "Event hour (London time)": "19", "Event minute (London time)": "00",
      "City": "Manchester", "Postcode": "M1 1AE", "Ticket price": "10", "Capacity": "100",
    })) await enter(label, value);
    await press("Publish");
    expect(content()).toContain("Add a performance slot.");
    expect(backend.marketplace.publish).not.toHaveBeenCalled();
    await press("Save draft");
    expect(backend.marketplace.saveDraft).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ slots: [] }));
  });

  it("uses blue for selected filters and dark styling when unselected", async () => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    const filter = () => renderer!.root.findByProps({ title: "Draft" }).findByType("Pressable");
    expect(filter().props.style[1]).toMatchObject({ backgroundColor: colors.filter, borderColor: colors.filterBorder });
    await press("Draft");
    expect(filter().props.style[1]).toMatchObject({ backgroundColor: colors.card, borderColor: colors.border });
    expect(renderer!.root.findByProps({ title: "New gig" }).findByType("Pressable").props.style[1])
      .toMatchObject({ backgroundColor: colors.successButton, borderColor: colors.successButtonBorder });
  });

  it("uses the unapplied filter colours while creation disables all filters", async () => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await press("Draft");
    const filterStyle = (title: string) => Object.assign({},
      ...renderer!.root.findByProps({ title }).findByType("Pressable").props.style.flat(Infinity).filter(Boolean));
    const filterLabelColor = (title: string) => Object.assign({},
      ...renderer!.root.findByProps({ title }).findByType("Text").props.style.flat(Infinity).filter(Boolean)).color;
    const unapplied = filterStyle("Draft");
    const labelColors = filters.map(filterLabelColor);
    await press("New gig");
    for (const [index, title] of filters.entries()) {
      expect(filterStyle(title)).toMatchObject({ backgroundColor: unapplied.backgroundColor, borderColor: unapplied.borderColor });
      expect(filterLabelColor(title)).toBe(labelColors[index]);
      expect(renderer!.root.findByProps({ title }).props.disabled).toBe(true);
    }
    await press("Cancel");
    expect(renderer!.root.findByProps({ title: "Draft" }).props.accessibilityState.selected).toBe(false);
    expect(renderer!.root.findByProps({ title: "Published" }).props.accessibilityState.selected).toBe(true);
  });

  it("shows owned gig summaries and opens the selected gig or creation", async () => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    const card = renderer?.root.findByProps({ accessibilityLabel: "Open gig Open gig" });
    const summary = (card?.findAllByType("Text") ?? []).map((node) => node.children.join("")).join("\n");
    for (const value of ["Open gig", "Monday 01/07/30", "The Venue, London", "PUBLISHED"]) expect(summary).toContain(value);
    expect(content()).not.toContain("Applications: 2");
    await open("Open gig");
    for (const value of ["19:00 - 19:45 - Confirmed Band", "20:00 - 20:45 - TBC"]) {
      expect(content()).toContain(value);
    }
    expect(content()).not.toContain("No guarantee");
    expect(content()).not.toContain("Applications: 2");
    expect(content()).not.toContain("Awaiting responses");
    expect(content()).not.toContain("Applications awaiting review");
    for (const value of ["Other promoter gig", "Private applicant", "Private band", "Other event band", "Other slot band"]) {
      expect(content()).not.toContain(value);
    }
    expect(renderer?.root.findAllByProps({ title: "Manage gig" })).toHaveLength(0);
    for (const title of ["Applications", "Invitations", "Confirmed bookings"]) {
      expect(renderer?.root.findAllByProps({ title })).toHaveLength(0);
    }
    await press("New gig");
    expect(renderer?.root.findByProps({ testID: "new-gig-card" })).toBeDefined();
    expect(renderer?.root.findByType("ScrollView").children[0]).toMatchObject({ props: { testID: "new-gig-card" } });
    expect(renderer?.root.findByProps({ title: "Cancel" }).findByType("Pressable").props.style[1])
      .toMatchObject({ backgroundColor: colors.primary });
    expect(renderer?.root.findByProps({ title: "Cancel" }).props.textStyle.fontSize).toBeGreaterThan(
      renderer?.root.findByProps({ title: "Draft" }).props.textStyle.fontSize);
    const filterRow = renderer?.root.findByProps({ accessibilityLabel: "Gig filters" });
    expect(filterRow?.findAllByType("View").slice(1).map((cell) => cell.props.style.width)).toEqual(["25%", "25%", "25%", "25%"]);
    expect(filterRow?.findAllByType(Button).map((button) => button.props.title)).toEqual(filters);
    expect(filterRow?.findAllByType(Button).every((button) => button.props.disabled)).toBe(true);
    expect(renderer?.root.findByProps({ title: "Draft" }).props.style)
      .toContainEqual({ backgroundColor: colors.card, borderColor: colors.border });
    const newGig = renderer?.root.findByProps({ title: "Cancel" });
    expect(newGig?.parent?.props.style).toEqual({ width: "25%", padding: 4 });
    expect(newGig?.parent?.parent?.props.style.justifyContent).toBe("center");
    expect(renderer?.root.findByProps({ title: "Draft" }).props.style[0]).toEqual(newGig?.props.style);
    expect(filterRow?.findAllByProps({ title: "New gig" })).toHaveLength(0);
    expect(renderer?.root.findAllByProps({ title: "All gigs" })).toHaveLength(0);
  });

  it("creates and publishes a gig inline even when no filters are selected", async () => {
    backend.marketplace.publish.mockImplementation(async (published) => {
      backend.marketplace.getEvents.mockResolvedValue([published, event]);
    });
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    for (const filter of filters) await press(filter);
    await press("New gig");
    const scroll = renderer?.root.findByType("ScrollView");
    expect(scroll?.findAllByProps({ testID: "new-gig-card" })).toHaveLength(1);
    expect(renderer?.root.findByProps({ accessibilityLabel: "Event title" })).toBeDefined();
    await press("Publish");
    expect(renderer?.root.findByProps({ testID: "required-title" }).props.style).toEqual({ color: colors.error });
    expect(backend.marketplace.publish).not.toHaveBeenCalled();
    await fillEvent();
    expect(renderer?.root.findByProps({ accessibilityLabel: "Event title" }).props.value).toBe("New event");
    expect(renderer?.root.findByProps({ title: "Publish" }).props.color).toBe(colors.successButton);
    await enter("Event year (London time)", "3");
    await press("Publish");
    expect(backend.marketplace.publish).not.toHaveBeenCalled();
    await enter("Event year (London time)", "30");
    await press("Publish");
    expect(backend.marketplace.publish).toHaveBeenCalledOnce();
    expect(backend.marketplace.publish).toHaveBeenCalledWith(expect.objectContaining({
      promoterId: promoter.id, title: "New event", status: "open", ticketPricePence: 1200,
      startsAt: "2030-07-01T18:00:00.000Z",
      slots: [expect.objectContaining({ startTime: "19:30", financialTerms: { type: "fixed_fee", amountPence: 12500 } })],
    }));
    expect(onMarketplaceChanged).toHaveBeenCalledOnce();
    expect(content()).toContain("Event published.");
    expect(renderer?.root.findAllByProps({ testID: "new-gig-card" })).toHaveLength(0);
    expect(renderer?.root.findByProps({ title: "Published" }).props.accessibilityState.selected).toBe(false);
    expect(renderer?.root.findAllByProps({ accessibilityLabel: "Open gig New event" })).toHaveLength(0);
    await press("Published");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig New event" })).toBeDefined();
  });

  it("saves an incomplete private draft, reopens it and publishes it", async () => {
    backend.marketplace.saveDraft.mockImplementation(async (id, data) => {
      backend.marketplace.getDrafts.mockResolvedValue([{ id, promoterId: promoter.id, status: "draft", data }]);
    });
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await press("New gig");
    await enter("Description", "Work in progress");
    await press("Save draft");
    expect(backend.marketplace.saveDraft).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      title: "", description: "Work in progress", capacity: "", dateParts: expect.objectContaining({ day: "" }),
    }));
    await open("Untitled draft");
    await press("Edit");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Description" }).props.value).toBe("Work in progress");
    await fillEvent();
    await press("Publish");
    expect(backend.marketplace.publishDraft).toHaveBeenCalledWith(expect.objectContaining({ title: "New event" }));
    expect(backend.marketplace.publish).not.toHaveBeenCalled();
  });

  it("edits an owned gig inside its expanded card and refreshes the feed", async () => {
    backend.marketplace.edit.mockImplementation(async (edited) => {
      backend.marketplace.getEvents.mockResolvedValue([edited]);
    });
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    await press("Edit");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Event year (London time)" }).props.value).toBe("30");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Description" }).props.value).toBe("Music");
    await enter("Event title", "Updated gig");
    await press("Save");
    expect(backend.marketplace.edit).toHaveBeenCalledWith(expect.objectContaining({ id: event.id, title: "Updated gig" }));
    expect(onMarketplaceChanged).toHaveBeenCalledOnce();
    expect(content()).toContain("Event updated.");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Updated gig" })).toBeDefined();
  });

  it("uses the top cancel control and disables filters while editing", async () => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await press("Draft");
    await open("Open gig");
    await press("Edit");
    const filterRow = renderer!.root.findByProps({ accessibilityLabel: "Gig filters" });
    for (const button of filterRow.findAllByType(Button)) {
      expect(button.props.disabled).toBe(true);
      const style = Object.assign({}, ...button.findByType("Pressable").props.style.flat(Infinity).filter(Boolean));
      expect(style).toMatchObject({ backgroundColor: colors.card, borderColor: colors.border });
    }
    expect(renderer?.root.findByProps({ title: "Cancel" }).props.color).toBe(colors.primary);
    expect(renderer?.root.findAllByProps({ title: "Cancel editing" })).toHaveLength(0);
    expect(renderer?.root.findByProps({ title: "Save" }).props.color).toBe(colors.successButton);
    expect(renderer?.root.findByProps({ title: "Add slot" }).props.color).toBe(colors.amberButton);
    expect(renderer?.root.findByProps({ title: "Add slot" }).parent).toBe(renderer?.root.findByProps({ title: "Save" }).parent);
    expect(renderer?.root.findByProps({ title: "Save" }).parent?.props.style.flexDirection).toBe("row");
    expect(renderer?.root.findByType("ScrollView").props.refreshControl.props.enabled).toBe(false);
    await enter("Event title", "Unsaved change");
    await press("Cancel");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Open gig" })).toBeDefined();
    expect(renderer?.root.findByProps({ title: "Draft" }).props.accessibilityState.selected).toBe(false);
    expect(renderer?.root.findByProps({ title: "Published" }).props.accessibilityState.selected).toBe(true);
    expect(backend.marketplace.edit).not.toHaveBeenCalled();
  });

  it("keeps the top cancel control disabled while an edit is saving", async () => {
    let resolve: (() => void) | undefined;
    backend.marketplace.edit.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    await press("Edit");
    await press("Save");
    expect(renderer?.root.findByProps({ title: "Cancel" }).props.disabled).toBe(true);
    expect(backend.marketplace.edit).toHaveBeenCalledOnce();
    await act(async () => { resolve?.(); });
    expect(renderer?.root.findByProps({ title: "New gig" }).props.disabled).toBe(false);
  });

  it("uses the same field layout for creating and editing a gig", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-07-29T14:11:00Z"));
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await press("New gig");
    await press("Add slot");
    const labels = ["Event title", "Description", "Event day (London time)", "Event month (London time)",
      "Event year (London time)", "Event hour (London time)", "Event minute (London time)", "City", "Venue", "Postcode",
      "Ticket price", "Capacity", "Slot 1 start hour", "Slot 1 start minute", "Slot 1 duration (minutes)"];
    const fields = () => labels.map((label) => {
      const input = renderer!.root.findByProps({ accessibilityLabel: label });
      return { label, placeholder: input.props.placeholder, style: input.props.style };
    });
    const creationFields = fields();
    await press("Cancel");
    await open("Open gig");
    await press("Edit");
    expect(fields()).toEqual(creationFields);
    now.mockRestore();
  });

  it("preserves fractional values and the original instant of an ambiguous London time", async () => {
    const original: LiveEvent = {
      ...event, startsAt: "2030-10-27T01:30:45.000Z", ticketPricePence: 1234,
      slots: [{ ...event.slots[0], financialTerms: { type: "fixed_fee", amountPence: 7550 } }],
    };
    backend.marketplace.getEvents.mockResolvedValue([original]);
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    await press("Edit");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Ticket price" }).props.value).toBe("12.34");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Slot 1 fixed fee (GBP)" }).props.value).toBe("75.50");
    await press("Save");
    expect(backend.marketplace.edit).toHaveBeenCalledWith({ ...original, locationDetails: { city: "London", postcode: "" } });
  });

  it("uses the creation form for editing and preserves existing slot details", async () => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    const buttons = renderer?.root.findByProps({ title: "Edit" }).parent;
    expect(buttons?.props.style).toMatchObject({ flexDirection: "row" });
    expect(buttons?.findByProps({ title: "Cancel" })).toBeDefined();
    await press("Edit");
    for (const [label, value] of Object.entries({
      "Event title": "Open gig", "Description": "Music", "City": "London",
      "Event day (London time)": "01", "Event month (London time)": "07",
      "Event year (London time)": "30", "Event hour (London time)": "19", "Event minute (London time)": "00",
      "Slot 1 start hour": "19", "Slot 1 start minute": "00",
    })) {
      expect(renderer?.root.findByProps({ accessibilityLabel: label }).props.value).toBe(value);
    }
    await enter("Event day (London time)", "99");
    await press("Save");
    expect(content()).toContain("Enter a valid London date and time as DD/MM/YY HH:MM");
    expect(backend.marketplace.edit).not.toHaveBeenCalled();
    await enter("Event day (London time)", "02");
    await enter("City", "Bristol");
    await enter("Postcode", "BS1 1AA");
    await enter("Description", "New description");
    await enter("Slot 1 start minute", "15");
    await pressOption("Slot 2: Fee");
    await enter("Slot 2 fixed fee (GBP)", "75.50");
    await press("Save");
    expect(backend.marketplace.edit).toHaveBeenCalledWith(expect.objectContaining({
      startsAt: "2030-07-02T18:00:00.000Z", description: "New description",
      locationDetails: { city: "Bristol", postcode: "BS1 1AA", currencyCode: "GBP", currencySymbol: "£" },
      slots: [expect.objectContaining({ id: "filled", status: "filled", startTime: "19:15" }),
        expect.objectContaining({ financialTerms: { type: "fixed_fee", amountPence: 7550 } })],
    }));
  });

  it("orders gig applicants by status and expands only their own application details", async () => {
    backend.marketplace.getConfirmedBookings.mockResolvedValue([]);
    backend.marketplace.getApplications.mockResolvedValue([
      { ...application, id: "declined", bandName: "Promoter declined", status: "declined" },
      { ...application, id: "band-declined", bandName: "Band declined", status: "declined", invitedAt: event.startsAt },
      { ...application, id: "cancelled", bandName: "Cancelled band", status: "cancelled" },
      { ...application, id: "accepted", bandName: "Confirmed band", status: "accepted" },
      { ...application, id: "invited", bandName: "Invited band", status: "invited" },
      { ...application, id: "pending", bandName: "Pending band", message: "We would love to play" },
      { ...application, id: "private", eventId: "private", bandName: "Private applicant", message: "Private message" },
    ]);
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    expect(content()).not.toContain("Pending band - Applied");
    await swipe(30);
    expect(content()).toContain("Activity");
    const close = renderer?.root.findByProps({ accessibilityLabel: "Gig activity controls" });
    expect(close?.props.onPress).toBeUndefined();
    expect(close?.props.pointerEvents).toBe("none");
    const bandRow = renderer?.root.findByProps({ accessibilityLabel: "Pending band, Applied" });
    let ancestor = bandRow?.parent;
    while (ancestor) {
      expect(ancestor).not.toBe(close);
      ancestor = ancestor.parent;
    }
    const names = content().split("\n").filter((line) => / - (Applied|Invited|Confirmed|Cancelled|Declined|Declined invitation)$/.test(line));
    expect(names).toEqual([
      "Pending band - Applied", "Invited band - Invited", "Confirmed band - Confirmed", "Cancelled band - Cancelled",
      "Band declined - Declined invitation", "Promoter declined - Declined",
    ]);
    expect(content()).not.toContain("We would love to play");
    expect(content()).not.toContain("Private applicant");
    await act(async () => {
      renderer?.root.findByProps({ accessibilityLabel: "Pending band, Applied" }).props.onPress();
    });
    expect(content()).toContain("Applied at 12:00, 01/01/30");
    expect(content()).toContain("We would love to play");
    const message = renderer?.root.findAllByType("Text").find((node) =>
      node.children.some((child) => typeof child === "string" && child.includes("We would love to play")));
    expect(message?.findAllByType("Text").some((node) => node.children.join("") === "-\u00a0Pending\u00a0band")).toBe(true);
    expect(content()).not.toContain("Private message");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Open gig" }).props.accessibilityState.expanded).toBe(true);
    await act(async () => { renderer?.root.findByProps({ testID: "application-row-background-pending" }).props.onPress(); });
    expect(content()).not.toContain("We would love to play");
    expect(content()).toContain("Activity");
    expect(renderer?.root.findByProps({ testID: "gig-card-front" }).props.accessibilityElementsHidden).toBe(true);
  });

  it("invites an eligible applicant from the expanded row and refreshes the gig", async () => {
    backend.marketplace.getApplications.mockResolvedValue([application]);
    backend.marketplace.inviteToSlot.mockImplementation(async () => {
      backend.marketplace.getApplications.mockResolvedValue([{ ...application, status: "invited", invitation: invitation(application.id), invitedAt: event.startsAt }]);
    });
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    await swipe(30);
    await act(async () => {
      renderer?.root.findByProps({ accessibilityLabel: "Band, Applied" }).props.onPress();
    });
    await press("Invite Band");
    await enter("Offer fee (GBP)", "100");
    await press("Send invitation");
    expect(backend.marketplace.inviteToSlot).toHaveBeenCalledExactlyOnceWith(application.id, "free",
      { type: "fixed_fee", amountPence: 10000 });
    expect(onMarketplaceChanged).toHaveBeenCalledOnce();
    await swipe(30);
    expect(content()).toContain("Band - Invited");
  });

  it("prevents inviting another band for a slot with an active invitation", async () => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    await swipe(30);
    await act(async () => {
      renderer?.root.findByProps({ accessibilityLabel: "Band, Applied" }).props.onPress();
    });
    expect(content()).toContain("No slots available for an invitation.");
    expect(renderer?.root.findAllByProps({ title: "Invite Band" })).toHaveLength(0);
  });

  it("reports invitation failures after a card is collapsed", async () => {
    let reject: ((reason: Error) => void) | undefined;
    backend.marketplace.getApplications.mockResolvedValue([application]);
    backend.marketplace.inviteToSlot.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    await swipe(30);
    await act(async () => {
      renderer?.root.findByProps({ accessibilityLabel: "Band, Applied" }).props.onPress();
    });
    await press("Invite Band");
    await enter("Offer fee (GBP)", "100");
    await press("Send invitation");
    await swipe(-30);
    await open("Open gig");
    await act(async () => { reject?.(new Error("Invitation offline")); });
    expect(onMarketplaceChanged).toHaveBeenCalledOnce();
    expect(onMutationError).toHaveBeenCalledWith(expect.stringContaining("Invitation offline"));
  });

  it("does not report a previous promoter's late invitation failure to a new account", async () => {
    let reject: ((reason: Error) => void) | undefined;
    backend.marketplace.getApplications.mockResolvedValue([application]);
    backend.marketplace.inviteToSlot.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    await swipe(30);
    await act(async () => {
      renderer?.root.findByProps({ accessibilityLabel: "Band, Applied" }).props.onPress();
    });
    await press("Invite Band");
    await enter("Offer fee (GBP)", "100");
    await press("Send invitation");
    await act(async () => { renderer?.update(<PromoterGigsScreen {...props()} account={{ ...promoter, id: "other" }} />); });
    await act(async () => { reject?.(new Error("Invitation offline")); });
    expect(onMarketplaceChanged).not.toHaveBeenCalled();
    expect(onMutationError).not.toHaveBeenCalled();
    expect(content()).not.toContain("Band - Applied");
  });

  it("confirms cancellation inside the gig card and refreshes its status", async () => {
    backend.marketplace.cancel.mockImplementation(async () => {
      backend.marketplace.getEvents.mockResolvedValue([{ ...event, status: "cancelled" }]);
    });
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    await press("Cancel");
    expect(backend.marketplace.cancel).not.toHaveBeenCalled();
    expect(content()).toContain("Are you sure? Bookings, applications and requests will also be cancelled.");
    expect(renderer?.root.findByProps({ title: "Keep" })).toBeDefined();
    await press("Confirm");
    expect(backend.marketplace.cancel).toHaveBeenCalledExactlyOnceWith(event.id);
    expect(onMarketplaceChanged).toHaveBeenCalledOnce();
    expect(content()).toContain("Event cancelled.");
    expect(content()).toContain("CANCELLED");
  });

  it("reports cancellation failures and refreshes after the card is collapsed", async () => {
    let reject: ((reason: Error) => void) | undefined;
    backend.marketplace.cancel.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    await press("Cancel");
    await press("Confirm");
    await open("Open gig");
    await act(async () => { reject?.(new Error("Connection lost")); });
    expect(onMarketplaceChanged).toHaveBeenCalledOnce();
    expect(onMutationError).toHaveBeenCalledWith(expect.stringContaining("Connection lost"));
  });

  it("uses accessible placeholders and current London date and time in the inline form", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-07-29T14:11:00Z"));
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await press("New gig");
    await press("Add slot");
    now.mockRestore();
    const card = renderer?.root.findByProps({ testID: "new-gig-card" });
    for (const [accessibilityLabel, label] of [
      ["Event title", "Event title"], ["Description", "Description"], ["Venue", "Venue"],
      ["City", "City"], ["Postcode", "Postcode"],
      ["Ticket price", "Ticket price"], ["Capacity", "Capacity"],
      ["Slot 1 duration (minutes)", "Duration (minutes)"], ["Slot 1 fixed fee (GBP)", ""],
    ]) {
      const input = card?.findByProps({ accessibilityLabel });
      expect(input?.props.placeholder).toBe("...");
      expect([input?.parent, input?.parent?.parent].some((container) =>
        container?.findAllByType("Text").some((text) => text.children.join("").startsWith(label)))).toBe(true);
    }
    expect(content()).not.toContain("Create event");
    expect(content()).not.toContain("Publishing as");
    for (const [part, placeholder] of Object.entries({ day: "29", month: "07", year: "26", hour: "15", minute: "11" })) {
      const input = card?.findByProps({ accessibilityLabel: `Event ${part} (London time)` });
      expect(input?.props.placeholder).toBe(placeholder);
      expect(input?.props.value).toBe("");
      expect(input?.props.maxLength).toBe(2);
      expect(input?.props.style).toContainEqual({ width: 44, minWidth: 0, paddingVertical: 8, paddingHorizontal: 0, textAlign: "center" });
      expect(input?.parent?.findAllByType("Text").some((text) =>
        text.children.join("").startsWith(part[0].toUpperCase() + part.slice(1)))).toBe(!["hour", "minute"].includes(part));
    }
    for (const part of ["hour", "minute"]) {
      const input = card?.findByProps({ accessibilityLabel: `Slot 1 start ${part}` });
      expect(input?.parent?.findAllByType("Text").some((text) =>
        text.children.join("").startsWith(part[0].toUpperCase() + part.slice(1)))).toBe(false);
    }
    const addSlot = card?.findByProps({ title: "Add slot" });
    const publish = card?.findByProps({ title: "Publish" });
    expect(addSlot?.props.color).toBe(colors.amberButton);
    expect(addSlot?.findByType("Pressable").props.style[1])
      .toMatchObject({ backgroundColor: "#DEA039", borderColor: "#906825" });
    expect(addSlot?.parent).toBe(publish?.parent);
    expect(addSlot?.parent?.props.style.flexDirection).toBe("row");
    await act(async () => {
      card?.findByProps({ accessibilityLabel: "Event day (London time)" }).props.onLayout({ nativeEvent: { layout: { height: 38 } } });
    });
    for (const part of ["day", "month", "year", "hour", "minute"]) {
      expect(card?.findByProps({ accessibilityLabel: `Event ${part} (London time)` }).props.style)
        .toContainEqual({ width: 38 });
    }
    const row = card?.findByProps({ accessibilityLabel: "Event day (London time)" }).parent?.parent?.parent?.parent;
    const separators = row?.findAllByType("Text").filter((text) => text.children.join("") === "/" || text.children.join("") === ":");
    expect(separators).toHaveLength(3);
    for (const separator of separators ?? []) expect(separator.parent?.props.style).toContainEqual({ marginHorizontal: 5.5, justifyContent: "center" });
    expect(row?.props.style.justifyContent).toBe("space-between");
    expect(row?.props.style.flexWrap).toBe("wrap");
  });

  it("marks missing compulsory fields and scrolls to the first, without blocking draft saves", async () => {
    const scrollTo = vi.fn();
    const measured: string[] = [];
    await act(async () => {
      renderer = create(<PromoterGigsScreen {...props()} />, { createNodeMock: (element) => {
        if (element.type === "ScrollView") return { getInnerViewNode: () => 1, scrollTo };
        if (element.type === "View") return { measureLayout: (_target: unknown, success: (x: number, y: number) => void) => {
          measured.push(element.props.testID); success(0, 128);
        } };
        return null;
      } });
    });
    await press("New gig");
    await press("Add slot");
    scrollTo.mockClear();
    await press("Publish");
    expect(backend.marketplace.publish).not.toHaveBeenCalled();
    expect(measured).toEqual(["field-title"]);
    expect(scrollTo).toHaveBeenCalledWith({ y: 112, animated: true });
    for (const key of ["title", "description", "day", "city", "postcode", "price", "capacity", "slot-0-duration", "slot-0-fee"]) {
      expect(renderer?.root.findByProps({ testID: `required-${key}` }).props.style).toEqual({ color: colors.error });
    }
    expect(content()).not.toContain("Enter a valid London date");
    await enter("Event title", "Example");
    expect(renderer?.root.findByProps({ testID: "required-title" }).props.style).toBeUndefined();
    await press("Publish");
    expect(measured).toEqual(["field-title", "field-description"]);
    await press("Save draft");
    expect(backend.marketplace.saveDraft).toHaveBeenCalledOnce();
  });

  it("places ticket price and capacity side by side and uses amber edit buttons", async () => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    expect(renderer?.root.findByProps({ title: "Edit" }).props.color).toBe(colors.amberButton);
    await press("New gig");
    const price = renderer?.root.findByProps({ accessibilityLabel: "Ticket price" });
    const capacity = renderer?.root.findByProps({ accessibilityLabel: "Capacity" });
    let row = price?.parent;
    while (row && !row.findAllByProps({ accessibilityLabel: "Capacity" }).length) row = row.parent;
    expect(row?.props.style.flexDirection).toBe("row");
    expect(capacity?.props.value).toBe("");
    expect(row?.findByProps({ testID: "field-price" }).parent?.parent?.props.style.minWidth).toBeGreaterThanOrEqual(80);
    expect(row?.findByProps({ testID: "field-capacity" }).parent?.parent?.props.style.minWidth).toBeGreaterThanOrEqual(100);
  });

  it("marks and scrolls to missing fields in a newly added slot", async () => {
    const measured: string[] = [];
    await act(async () => {
      renderer = create(<PromoterGigsScreen {...props()} />, { createNodeMock: (element) => {
        if (element.type === "ScrollView") return { getInnerViewNode: () => 1, scrollTo: vi.fn() };
        if (element.type === "View") return { measureLayout: (_target: unknown, success: (x: number, y: number) => void) => {
          measured.push(element.props.testID); success(0, 100);
        } };
        return null;
      } });
    });
    await press("New gig");
    await fillEvent();
    await press("Add slot");
    await press("Publish");
    expect(measured).toEqual(["field-slot-1-hour"]);
    for (const field of ["hour", "minute", "duration", "fee"]) {
      expect(renderer?.root.findByProps({ testID: `required-slot-1-${field}` }).props.style).toEqual({ color: colors.error });
    }
    expect(backend.marketplace.publish).not.toHaveBeenCalled();
  });

  it("lays out slot time and fee options and updates the selected explanation", async () => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await press("New gig");
    await press("Add slot");
    const root = renderer!.root;
    expect(content()).toContain("Slot 1");
    expect(content()).not.toContain("Slot 1 (available)");
    expect(content()).not.toContain("Financial arrangement:");
    const day = root.findByProps({ accessibilityLabel: "Event hour (London time)" });
    const hour = root.findByProps({ accessibilityLabel: "Slot 1 start hour" });
    const duration = root.findByProps({ accessibilityLabel: "Slot 1 duration (minutes)" });
    expect(hour.props.style).toEqual(day.props.style);
    let slotTimeRow = hour.parent;
    while (slotTimeRow && !slotTimeRow.findAllByProps({ accessibilityLabel: "Slot 1 duration (minutes)" }).length) {
      slotTimeRow = slotTimeRow.parent;
    }
    expect(slotTimeRow?.findAllByProps({ accessibilityLabel: "Slot 1 duration (minutes)" })).toHaveLength(1);
    expect(slotTimeRow?.props.style.flexDirection).toBe("row");
    const options = root.findAllByType(Button).filter((button) => String(button.props.accessibilityLabel).startsWith("Slot 1:"));
    expect(options.map((button) => button.props.title)).toEqual(["£", "%", "£ + %"]);
    expect(options.every((button) => button.parent === options[0].parent)).toBe(true);
    expect(options[0].parent?.props.style.flexDirection).toBe("row");
    expect(options[0].props.accessibilityState.selected).toBe(true);
    expect(content().split("\n")).not.toContain("Fee");
    await pressOption("Slot 1: Percentage ticket sales");
    expect(content()).toContain("Percentage ticket sales");
    expect(root.findAllByType(Button).find((button) =>
      button.props.accessibilityLabel === "Slot 1: Percentage ticket sales")?.props.accessibilityState.selected).toBe(true);
    await pressOption("Slot 1: Fee plus percentage ticket sales");
    expect(content()).toContain("Fee plus percentage ticket sales");
    const fee = root.findByProps({ accessibilityLabel: "Slot 1 guaranteed minimum (GBP)" });
    const percentage = root.findByProps({ accessibilityLabel: "Slot 1 percentage" });
    let termsRow = fee.parent;
    while (termsRow && !termsRow.findAllByProps({ accessibilityLabel: "Slot 1 percentage" }).length) {
      termsRow = termsRow.parent;
    }
    expect(termsRow?.findAllByProps({ accessibilityLabel: "Slot 1 percentage" })).toHaveLength(1);
    expect(termsRow?.props.style.flexDirection).toBe("row");
    expect(root.findAllByType(Button).some((button) =>
      String(button.props.accessibilityLabel).includes("Door split") ||
      String(button.props.accessibilityLabel).includes("No guarantee"))).toBe(false);
  });

  it.each(["percentage_ticket_revenue", "guaranteed_minimum_plus_percentage"] as const)(
    "persists the selected percentage basis for %s", async (type) => {
      await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
      await press("New gig");
      await fillEvent();
      await pressOption(type === "percentage_ticket_revenue"
        ? "Slot 1: Percentage ticket sales" : "Slot 1: Fee plus percentage ticket sales");
      await enter("Slot 1 percentage", "25");
      if (type === "guaranteed_minimum_plus_percentage") await enter("Slot 1 guaranteed minimum (GBP)", "100");
      expect(renderer!.root.findByProps({ accessibilityLabel: "Slot 1 ticket revenue basis" }).props.accessibilityHint).toContain("not selected");
      await pressOption("Slot 1 net ticket revenue");
      expect(renderer!.root.findByProps({ accessibilityLabel: "Slot 1 ticket revenue basis" }).props.accessibilityState.checked).toBe(true);
      await press("Publish");
      expect(backend.marketplace.publish).toHaveBeenCalledWith(expect.objectContaining({
        slots: [expect.objectContaining({ financialTerms: expect.objectContaining({ type, percentage: 25, basis: "net" }) })],
      }));
    },
  );

  it.each([
    ["Door split", { type: "door_split" as const, bandPercentage: 55 }],
    ["No guarantee", { type: "no_guarantee" as const }],
  ])("preserves existing %s terms when editing without selecting them", async (label, financialTerms) => {
    const original: LiveEvent = { ...event, slots: [{ ...event.slots[0], financialTerms }] };
    backend.marketplace.getEvents.mockResolvedValue([original]);
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    await press("Edit");
    expect(content()).toContain(`Existing terms: ${label}`);
    expect(renderer?.root.findAllByProps({ testID: "required-slot-0-basis" })).toHaveLength(0);
    expect(renderer?.root.findAllByType(Button).some((button) =>
      String(button.props.accessibilityLabel).includes(label))).toBe(false);
    await press("Save");
    expect(backend.marketplace.edit).toHaveBeenCalledWith({ ...original, locationDetails: { city: "London", postcode: "" } });
  });

  it("requires a basis when changing a legacy door split", async () => {
    const original: LiveEvent = { ...event, slots: [{ ...event.slots[0],
      financialTerms: { type: "door_split", bandPercentage: 55 } }] };
    backend.marketplace.getEvents.mockResolvedValue([original]);
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    await press("Edit");
    await enter("Slot 1 percentage", "60");
    await press("Save");
    expect(renderer?.root.findByProps({ testID: "required-slot-0-basis" }).props.style).toEqual({ color: colors.error });
    expect(backend.marketplace.edit).not.toHaveBeenCalled();
    await pressOption("Slot 1 net ticket revenue");
    await press("Save");
    expect(backend.marketplace.edit).toHaveBeenCalledWith(expect.objectContaining({
      slots: [expect.objectContaining({ financialTerms: { type: "door_split", bandPercentage: 60, basis: "net" } })],
    }));
  });

  it("rejects non-digits in numeric fields and preserves whole-pound amounts", async () => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await press("New gig");
    await press("Add slot");
    for (const [label, valid, invalid] of [
      ["Event day (London time)", "01", "0a"],
      ["Event month (London time)", "07", "07/"],
      ["Event year (London time)", "30", "2030"],
      ["Event hour (London time)", "19", "1a"],
      ["Event minute (London time)", "00", "0-"],
      ["Ticket price", "12", "12.5"],
      ["Capacity", "200", "-200"],
      ["Slot 1 start hour", "19", "19:"],
      ["Slot 1 start minute", "30", "3a"],
      ["Slot 1 duration (minutes)", "45", "4e5"],
      ["Slot 1 fixed fee (GBP)", "125", "125.50"],
    ]) {
      await enter(label, valid);
      await enter(label, invalid);
      const input = renderer?.root.findByProps({ accessibilityLabel: label });
      expect(input?.props.value).toBe(valid);
      expect(input?.props.keyboardType).toBe("number-pad");
    }
    await pressOption("Slot 1: Percentage ticket sales");
    await enter("Slot 1 percentage", "55");
    await enter("Slot 1 percentage", "55.5");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Slot 1 percentage" }).props.value).toBe("55");
    await pressOption("Slot 1: Fee plus percentage ticket sales");
    await enter("Slot 1 guaranteed minimum (GBP)", "25");
    await enter("Slot 1 guaranteed minimum (GBP)", "25.50");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Slot 1 guaranteed minimum (GBP)" }).props.value).toBe("25");
  });

  it("validates London clock changes with separate date and time inputs", async () => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await press("New gig");
    await fillEvent();
    await enter("Event day (London time)", "31");
    await enter("Event month (London time)", "03");
    await enter("Event hour (London time)", "01");
    await enter("Event minute (London time)", "30");
    await press("Publish");
    expect(content()).toContain("does not exist");
    await enter("Event day (London time)", "27");
    await enter("Event month (London time)", "10");
    await press("Publish");
    expect(content()).toContain("Choose an occurrence");
    const first = renderer?.root.findAllByType(Button).find((button) => String(button.props.title).startsWith("First occurrence"));
    await act(async () => { first?.props.onPress(); });
    await press("Publish");
    expect(backend.marketplace.publish).toHaveBeenCalledWith(expect.objectContaining({ startsAt: "2030-10-27T00:30:00.000Z" }));
  });

  it("preserves the inline editor on refresh and failures, and closes it on cancel", async () => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await press("New gig");
    await fillEvent();
    backend.marketplace.getEvents.mockRejectedValueOnce(new Error("Events offline"));
    const scroll = renderer?.root.findByType("ScrollView");
    await act(async () => { scroll?.props.refreshControl.props.onRefresh(); });
    expect(content()).toContain("Events offline");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Event title" }).props.value).toBe("New event");
    backend.marketplace.publish.mockRejectedValueOnce(new Error("Publish offline"));
    await press("Publish");
    expect(content()).toContain("Publish offline");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Event title" }).props.value).toBe("New event");
    await press("Cancel");
    expect(renderer?.root.findAllByProps({ testID: "new-gig-card" })).toHaveLength(0);
  });

  it("does not keep another promoter's draft or notify their late save", async () => {
    let resolve: (() => void) | undefined;
    backend.marketplace.publish.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await press("New gig");
    await fillEvent();
    await press("Publish");
    await act(async () => {
      renderer?.update(<PromoterGigsScreen {...props()} account={{ ...promoter, id: "other" }} />);
    });
    expect(renderer?.root.findAllByProps({ testID: "new-gig-card" })).toHaveLength(0);
    await act(async () => { resolve?.(); });
    expect(onMarketplaceChanged).not.toHaveBeenCalled();
    expect(content()).not.toContain("Event published.");
  });

  it.each([
    ["Draft", "Draft gig"], ["Published", "Open gig"],
    ["Completed", "Completed gig"], ["Cancelled", "Cancelled gig"],
  ] as const)("filters %s gigs", async (filter, title) => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    for (const item of filters) {
      expect(renderer?.root.findByProps({ title: item }).props.accessibilityState.selected).toBe(true);
      if (item !== filter) await press(item);
    }
    expect(renderer?.root.findByProps({ title: filter }).props.accessibilityState.selected).toBe(true);
    expect(renderer?.root.findByProps({ accessibilityLabel: `Open gig ${title}` })).toBeDefined();
    expect(renderer?.root.findAllByProps({ accessibilityRole: "button" })
      .filter((node) => String(node.props.accessibilityLabel).startsWith("Open gig "))).toHaveLength(1);
    await press(filter);
    expect(renderer?.root.findByProps({ title: filter }).props.accessibilityState.selected).toBe(false);
    expect(renderer?.root.findAllByProps({ accessibilityRole: "button" })
      .filter((node) => String(node.props.accessibilityLabel).startsWith("Open gig "))).toHaveLength(0);
    expect(renderer?.root.findAllByType("EmptyGigTumbleweed")).toHaveLength(0);
    await press("Draft");
    await press("Published");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Draft gig" })).toBeDefined();
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Open gig" })).toBeDefined();
    expect(renderer?.root.findAllByProps({ accessibilityLabel: "Open gig Cancelled gig" })).toHaveLength(0);
  });

  it("does not fetch for non-promoters and reports event loading failures with retry", async () => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} account={{ ...promoter, accountType: "band" }} />); });
    expect(content()).toContain("Only promoters");
    expect(backend.marketplace.getEvents).not.toHaveBeenCalled();
    backend.marketplace.getEvents.mockRejectedValueOnce(new Error("Events unavailable"));
    await act(async () => { renderer?.update(<PromoterGigsScreen {...props()} />); });
    expect(content()).toContain("Events unavailable");
    await press("Retry gigs");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Open gig" })).toBeDefined();
  });

  it("keeps owned gigs manageable without inventing counts when detail requests fail", async () => {
    backend.marketplace.getApplications.mockRejectedValueOnce(new Error("Applications offline"));
    backend.marketplace.getConfirmedBookings.mockRejectedValueOnce(new Error("Bookings offline"));
    backend.getAllProfiles.mockRejectedValueOnce(new Error("Profiles offline"));
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    expect(content()).toContain("Applications offline");
    expect(content()).toContain("Bookings offline");
    expect(content()).toContain("Profiles offline");
    await open("Open gig");
    expect(content()).toContain("Venue unavailable");
    expect(content()).not.toContain("Applications: 0");
    expect(renderer?.root.findByProps({ title: "Edit" })).toBeDefined();
    await press("Retry gig details");
    await swipe(30);
    expect(content()).toContain("Band - Applied");
    expect(content()).toContain("Confirmed Band");
  });

  it("expands and flips to timestamped updates without showing front content on the back", async () => {
    backend.marketplace.getApplications.mockResolvedValue([
      { ...application, message: "We would love to play" },
      { ...application, id: "invited", bandName: "Other Band", status: "invited", invitation: invitation("invited"), invitedAt: "2030-01-02T12:00:00Z" },
      { ...application, id: "accepted", bandName: "Confirmed Band", status: "accepted",
        invitation: invitation("accepted"), invitedAt: "2030-01-03T12:00:00Z", respondedAt: "2030-01-04T12:00:00Z" },
    ]);
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    expect(content()).toContain("Music");
    expect(content()).not.toContain("We would love to play");
    await swipe(30);
    expect(content()).toContain("Activity");
    expect(content()).not.toContain("We would love to play");
    await act(async () => {
      renderer?.root.findByProps({ accessibilityLabel: "Band, Applied" }).props.onPress();
    });
    expect(content()).toContain('"We would love to play"');
    expect(content()).toContain("Applied at 12:00, 01/01/30");
    expect(content()).not.toContain('Band - "We would love to play"');
    await act(async () => {
      renderer?.root.findByProps({ accessibilityLabel: "Other Band, Invited, 20:00 - 20:45" }).props.onPress();
    });
    expect(content()).toContain("Invited at 12:00, 02/01/30");
    expect(content()).not.toContain("Other Band invited at");
    await act(async () => {
      renderer?.root.findByProps({ accessibilityLabel: "Confirmed Band, Confirmed, 20:00 - 20:45" }).props.onPress();
    });
    expect(content().match(/Confirmed at/g)).toHaveLength(1);
    expect(content()).not.toContain("Open gig");
    expect(content()).not.toContain("Music");
    await swipe(-30);
    expect(content()).toContain("Open gig");
    expect(content()).not.toContain("We would love to play");
    await swipe(-30);
    await swipe(30);
    await open("Open gig");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Open gig" }).props.accessibilityState.expanded).toBe(false);
  });

  it("keeps the back open on a blank-area tap and only flips back on a swipe", async () => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    const faces = renderer?.root.findByProps({ testID: "gig-card-faces" });
    expect(faces?.props.onMoveShouldSetPanResponderCapture(null, { dx: 12, dy: 1 })).toBe(false);
    expect(faces?.props.onMoveShouldSetPanResponderCapture(null, { dx: 24, dy: 1 })).toBe(true);
    await swipe(30);
    const heading = renderer?.root.findAllByType("Text").find((node) => node.children.join("") === "Activity");
    expect(heading?.props.pointerEvents).toBe("none");
    const controls = renderer?.root.findByProps({ accessibilityLabel: "Gig activity controls" });
    expect(controls?.props.onPress).toBeUndefined();
    expect(controls?.props.pointerEvents).toBe("none");
    vi.mocked(Animated.timing).mockClear();
    await swipe(0);
    expect(Animated.timing).not.toHaveBeenCalled();
    expect(content()).toContain("Activity");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Open gig" }).props.accessibilityState.expanded).toBe(true);
    await swipe(-30);
    expect(renderer?.root.findByProps({ testID: "gig-card-front" }).props.accessibilityElementsHidden).toBe(false);
    expect(content()).toContain("Music");
    expect(content()).not.toContain("Activity");
    await act(async () => { renderer?.root.findByProps({ testID: "gig-card-front-close" }).props.onPress(); });
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Open gig" }).props.accessibilityState.expanded).toBe(false);
  });

  it("keeps screen-reader actions for showing details and closing the gig", async () => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    await swipe(30);
    const controls = renderer?.root.findByProps({ accessibilityLabel: "Gig activity controls" });
    await act(async () => { controls?.props.onAccessibilityAction({ nativeEvent: { actionName: "showDetails" } }); });
    expect(content()).toContain("Music");
    await swipe(30);
    await act(async () => { controls?.props.onAccessibilityAction({ nativeEvent: { actionName: "closeGig" } }); });
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Open gig" }).props.accessibilityState.expanded).toBe(false);
  });

  it("disables flipping without updates and shows the band-style empty state for unmatched filters", async () => {
    backend.marketplace.getEvents.mockResolvedValue([event]);
    backend.marketplace.getApplications.mockResolvedValue([]);
    backend.marketplace.getConfirmedBookings.mockResolvedValue([]);
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    expect(renderer?.root.findAllByProps({ testID: "gig-card-back" })).toHaveLength(0);
    await swipe(30);
    expect(content()).toContain("Open gig");
    for (const item of ["Published", "Completed", "Cancelled"]) await press(item);
    expect(renderer?.root.findAllByType("EmptyGigTumbleweed")).toHaveLength(1);
    expect(content()).not.toContain("No gigs in this filter.");
  });

  it("shows confirmed booking updates even if applications cannot be loaded", async () => {
    backend.marketplace.getApplications.mockRejectedValue(new Error("Applications offline"));
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    await swipe(30);
    expect(content()).toContain("Applications offline");
    await act(async () => { renderer?.root.findByProps({ accessibilityLabel: "Confirmed Band, Confirmed" }).props.onPress(); });
    expect(content()).toContain("Confirmed at");
  });

  it("shows a gig cancellation on the back without adding it to a band's updates", async () => {
    backend.marketplace.getEvents.mockResolvedValue([{
      ...event, status: "cancelled", cancelledAt: "2030-01-05T12:00:00Z",
    }]);
    backend.marketplace.getApplications.mockResolvedValue([application]);
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    await swipe(30);
    expect(content()).toContain("Gig cancelled at 12:00, 05/01/30");
    expect(content()).not.toContain("Applied at");
  });

  it("shows pre-cancellation application statuses when the whole gig is cancelled", async () => {
    backend.marketplace.getEvents.mockResolvedValue([{
      ...event, status: "cancelled", cancelledAt: "2030-01-05T12:00:00Z",
    }]);
    backend.marketplace.getConfirmedBookings.mockResolvedValue([]);
    backend.marketplace.getApplications.mockResolvedValue([
      { ...application, id: "accepted", bandName: "Confirmed band", status: "cancelled", statusBeforeCancellation: "accepted", invitation: invitation("accepted") },
      { ...application, id: "invited", bandName: "Invited band", status: "cancelled", statusBeforeCancellation: "invited" },
      { ...application, id: "pending", bandName: "Pending band", status: "cancelled", statusBeforeCancellation: "pending" },
      { ...application, id: "unknown", bandName: "Unknown band", status: "cancelled" },
      { ...application, id: "declined", bandName: "Declined band", status: "declined" },
    ]);
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    await swipe(30);
    const lines = content().split("\n");
    const names = lines.filter((line) => /^(Pending|Invited|Confirmed|Unknown|Declined) band - /.test(line));
    expect(names).toEqual([
      "Pending band - Applied", "Invited band - Invited", "Confirmed band - Confirmed",
      "Unknown band - Status unavailable", "Declined band - Declined",
    ]);
    const confirmed = renderer?.root.findByProps({ accessibilityLabel: "Confirmed band, Confirmed, 20:00 - 20:45" });
    expect(confirmed?.findByType("Text").props.style).toEqual({ color: colors.secondaryText });
    expect(content()).toContain("Gig cancelled at 12:00, 05/01/30");
    await act(async () => {
      renderer?.root.findByProps({ accessibilityLabel: "Pending band, Applied" }).props.onPress();
    });
    expect(renderer?.root.findAllByProps({ title: "Invite Pending band" })).toHaveLength(0);
  });

  it("nests a decline update under its band without repeating the name", async () => {
    backend.marketplace.getApplications.mockResolvedValue([{
      ...application, status: "declined", invitation: invitation(application.id), invitedAt: "2030-01-02T12:00:00Z", respondedAt: "2030-01-03T12:00:00Z",
    }]);
    backend.marketplace.getConfirmedBookings.mockResolvedValue([]);
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    await swipe(30);
    expect(content()).not.toContain("Declined at");
    await act(async () => {
      renderer?.root.findByProps({ accessibilityLabel: "Band, Declined invitation, 20:00 - 20:45" }).props.onPress();
    });
    expect(content()).toContain("Invited at 12:00, 02/01/30");
    expect(content()).toContain("Declined at 12:00, 03/01/30");
    expect(content()).not.toContain("Band declined at");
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
