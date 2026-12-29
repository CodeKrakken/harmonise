import React, { act } from "react";
import { Animated } from "react-native";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createBasicProfile } from "../backend/components/profileStore/profileStore";
import type { ConfirmedBooking, GigApplication, LiveEvent, LocalAccount, Profile } from "../shared.types";
import { PromoterGigsScreen } from "./PromoterGigsScreen";
import { Button, colors } from "./theme";

const navigation = vi.hoisted(() => ({ focused: true }));
vi.mock("@react-navigation/native", () => ({ useIsFocused: () => navigation.focused }));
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
    publish: vi.fn<(event: LiveEvent) => Promise<void>>(),
    edit: vi.fn<(event: LiveEvent) => Promise<void>>(),
    cancel: vi.fn<(eventId: string) => Promise<void>>(),
    invite: vi.fn<(applicationId: string) => Promise<void>>(),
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
  backend.marketplace.publish.mockResolvedValue(undefined);
  backend.marketplace.edit.mockResolvedValue(undefined);
  backend.marketplace.cancel.mockResolvedValue(undefined);
  backend.marketplace.invite.mockResolvedValue(undefined);
});
afterEach(async () => { if (renderer) await act(async () => { renderer?.unmount(); }); renderer = undefined; });
async function press(title: string) { await act(async () => { renderer?.root.findByProps({ title }).props.onPress(); }); }
async function enter(label: string, value: string) {
  await act(async () => { renderer?.root.findByProps({ accessibilityLabel: label }).props.onChangeText(value); });
}
async function fillEvent() {
  await enter("Event title", "New event");
  await enter("Description", "A night of music");
  await enter("Event day (London time)", "01");
  await enter("Event month (London time)", "07");
  await enter("Event year (London time)", "2030");
  await enter("Event hour (London time)", "19");
  await enter("Event minute (London time)", "00");
  await enter("Location", "Manchester");
  await enter("Ticket price (GBP)", "12");
  await enter("Capacity", "200");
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
  it("uses blue for selected filters and dark styling when unselected", async () => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    const filter = () => renderer!.root.findByProps({ title: "Draft" }).findByType("Pressable");
    expect(filter().props.style[1]).toMatchObject({ backgroundColor: colors.filter, borderColor: colors.filterBorder });
    await press("Draft");
    expect(filter().props.style[1]).toMatchObject({ backgroundColor: colors.card, borderColor: colors.border });
    expect(renderer!.root.findByProps({ title: "New gig" }).props.style)
      .toContainEqual({ backgroundColor: "#187642", borderColor: "#0B4928", borderWidth: 2 });
  });

  it("shows owned gig summaries and opens the selected gig or creation", async () => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    const card = renderer?.root.findByProps({ accessibilityLabel: "Open gig Open gig" });
    const summary = (card?.findAllByType("Text") ?? []).map((node) => node.children.join("")).join("\n");
    for (const value of ["Open gig", "Monday 01/07/30", "The Venue, London", "PUBLISHED"]) expect(summary).toContain(value);
    expect(content()).not.toContain("Applications: 2");
    await open("Open gig");
    for (const value of ["19:00 - 19:45 - Confirmed Band", "20:00 - 20:45 - TBC", "No guarantee"]) {
      expect(content()).toContain(value);
    }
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
    expect(renderer?.root.findByProps({ title: "New gig" }).props.style)
      .toContainEqual({ backgroundColor: "#187642", borderColor: "#0B4928", borderWidth: 2 });
    expect(renderer?.root.findByProps({ title: "New gig" }).props.textStyle.fontSize).toBeGreaterThan(
      renderer?.root.findByProps({ title: "Draft" }).props.textStyle.fontSize);
    const filterRow = renderer?.root.findByProps({ accessibilityLabel: "Gig filters" });
    expect(filterRow?.findAllByType("View").slice(1).map((cell) => cell.props.style.width)).toEqual(["25%", "25%", "25%", "25%"]);
    expect(filterRow?.findAllByType(Button).map((button) => button.props.title)).toEqual(filters);
    const newGig = renderer?.root.findByProps({ title: "New gig" });
    expect(newGig?.parent?.props.style).toEqual({ width: "25%", padding: 4 });
    expect(newGig?.parent?.parent?.props.style.justifyContent).toBe("center");
    expect(newGig?.props.style[0]).toEqual(renderer?.root.findByProps({ title: "Draft" }).props.style);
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
    await press("Publish event");
    expect(content()).toContain("valid London date and time");
    expect(backend.marketplace.publish).not.toHaveBeenCalled();
    await fillEvent();
    await press("New gig");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Event title" }).props.value).toBe("New event");
    await press("Publish event");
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

  it("edits an owned gig inside its expanded card and refreshes the feed", async () => {
    backend.marketplace.edit.mockImplementation(async (edited) => {
      backend.marketplace.getEvents.mockResolvedValue([edited]);
    });
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    await press("Edit Open gig");
    await enter("Event title", "Updated gig");
    await press("Save event");
    expect(backend.marketplace.edit).toHaveBeenCalledWith(expect.objectContaining({ id: event.id, title: "Updated gig" }));
    expect(onMarketplaceChanged).toHaveBeenCalledOnce();
    expect(content()).toContain("Event updated.");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Updated gig" })).toBeDefined();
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
    const bandRow = renderer?.root.findByProps({ accessibilityLabel: "Pending band, Applied, 20:00 - 20:45" });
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
      renderer?.root.findByProps({ accessibilityLabel: "Pending band, Applied, 20:00 - 20:45" }).props.onPress();
    });
    expect(content()).toContain("Applied at 12:00, 01/01/30");
    expect(content()).toContain("We would love to play");
    expect(content()).not.toContain("Private message");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Open gig Open gig" }).props.accessibilityState.expanded).toBe(true);
    await act(async () => {
      renderer?.root.findByProps({ accessibilityLabel: "Pending band, Applied, 20:00 - 20:45" }).props.onPress();
    });
    expect(content()).not.toContain("We would love to play");
    expect(content()).toContain("Activity");
    expect(renderer?.root.findByProps({ testID: "gig-card-front" }).props.accessibilityElementsHidden).toBe(true);
  });

  it("invites an eligible applicant from the expanded row and refreshes the gig", async () => {
    backend.marketplace.getApplications.mockResolvedValue([application]);
    backend.marketplace.invite.mockImplementation(async () => {
      backend.marketplace.getApplications.mockResolvedValue([{ ...application, status: "invited", invitedAt: event.startsAt }]);
    });
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    await swipe(30);
    await act(async () => {
      renderer?.root.findByProps({ accessibilityLabel: "Band, Applied, 20:00 - 20:45" }).props.onPress();
    });
    await press("Invite Band");
    expect(backend.marketplace.invite).toHaveBeenCalledExactlyOnceWith(application.id);
    expect(onMarketplaceChanged).toHaveBeenCalledOnce();
    await swipe(30);
    expect(content()).toContain("Band - Invited");
  });

  it("prevents inviting another band for a slot with an active invitation", async () => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    await swipe(30);
    await act(async () => {
      renderer?.root.findByProps({ accessibilityLabel: "Band, Applied, 20:00 - 20:45" }).props.onPress();
    });
    expect(content()).toContain("Another invitation is active for this slot.");
    expect(renderer?.root.findAllByProps({ title: "Invite Band" })).toHaveLength(0);
  });

  it("reports invitation failures after a card is collapsed", async () => {
    let reject: ((reason: Error) => void) | undefined;
    backend.marketplace.getApplications.mockResolvedValue([application]);
    backend.marketplace.invite.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    await swipe(30);
    await act(async () => {
      renderer?.root.findByProps({ accessibilityLabel: "Band, Applied, 20:00 - 20:45" }).props.onPress();
    });
    await press("Invite Band");
    await swipe(-30);
    await open("Open gig");
    await act(async () => { reject?.(new Error("Invitation offline")); });
    expect(onMarketplaceChanged).toHaveBeenCalledOnce();
    expect(onMutationError).toHaveBeenCalledWith(expect.stringContaining("Invitation offline"));
  });

  it("does not report a previous promoter's late invitation failure to a new account", async () => {
    let reject: ((reason: Error) => void) | undefined;
    backend.marketplace.getApplications.mockResolvedValue([application]);
    backend.marketplace.invite.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    await swipe(30);
    await act(async () => {
      renderer?.root.findByProps({ accessibilityLabel: "Band, Applied, 20:00 - 20:45" }).props.onPress();
    });
    await press("Invite Band");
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
    await press("Cancel event Open gig");
    expect(backend.marketplace.cancel).not.toHaveBeenCalled();
    await press("Confirm cancellation of Open gig");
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
    await press("Cancel event Open gig");
    await press("Confirm cancellation of Open gig");
    await open("Open gig");
    await act(async () => { reject?.(new Error("Connection lost")); });
    expect(onMarketplaceChanged).toHaveBeenCalledOnce();
    expect(onMutationError).toHaveBeenCalledWith(expect.stringContaining("Connection lost"));
  });

  it("uses accessible placeholders and current London date and time in the inline form", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-07-29T14:11:00Z"));
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await press("New gig");
    now.mockRestore();
    const card = renderer?.root.findByProps({ testID: "new-gig-card" });
    for (const label of ["Event title", "Description", "Location", "Ticket price (GBP)", "Capacity",
      "Slot 1 duration (minutes)", "Slot 1 fixed fee (GBP)"]) {
      expect(card?.findByProps({ accessibilityLabel: label }).props.placeholder).toBe(label);
    }
    expect(content()).not.toContain("Create event");
    expect(content()).not.toContain("Publishing as");
    for (const [part, placeholder] of Object.entries({ day: "29", month: "07", year: "2026", hour: "15", minute: "11" })) {
      const input = card?.findByProps({ accessibilityLabel: `Event ${part} (London time)` });
      expect(input?.props.placeholder).toBe(placeholder);
      expect(input?.props.value).toBe("");
    }
  });

  it("rejects non-digits in numeric fields and preserves whole-pound amounts", async () => {
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await press("New gig");
    for (const [label, valid, invalid] of [
      ["Event day (London time)", "01", "0a"],
      ["Event month (London time)", "07", "07/"],
      ["Event year (London time)", "2030", "20300"],
      ["Event hour (London time)", "19", "1a"],
      ["Event minute (London time)", "00", "0-"],
      ["Ticket price (GBP)", "12", "12.5"],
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
    await press("Slot 1: Door split");
    await enter("Slot 1 percentage", "55");
    await enter("Slot 1 percentage", "55.5");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Slot 1 percentage" }).props.value).toBe("55");
    await press("Slot 1: Guarantee plus percentage");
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
    await press("Publish event");
    expect(content()).toContain("does not exist");
    await enter("Event day (London time)", "27");
    await enter("Event month (London time)", "10");
    await press("Publish event");
    expect(content()).toContain("Choose an occurrence");
    const first = renderer?.root.findAllByType(Button).find((button) => String(button.props.title).startsWith("First occurrence"));
    await act(async () => { first?.props.onPress(); });
    await press("Publish event");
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
    await press("Publish event");
    expect(content()).toContain("Publish offline");
    expect(renderer?.root.findByProps({ accessibilityLabel: "Event title" }).props.value).toBe("New event");
    await press("Cancel editing");
    expect(renderer?.root.findAllByProps({ testID: "new-gig-card" })).toHaveLength(0);
  });

  it("does not keep another promoter's draft or notify their late save", async () => {
    let resolve: (() => void) | undefined;
    backend.marketplace.publish.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await press("New gig");
    await fillEvent();
    await press("Publish event");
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
    expect(renderer?.root.findByProps({ title: "Edit Open gig" })).toBeDefined();
    await press("Retry gig details");
    await swipe(30);
    expect(content()).toContain("Band - Applied");
    expect(content()).toContain("Confirmed Band");
  });

  it("expands and flips to timestamped updates without showing front content on the back", async () => {
    backend.marketplace.getApplications.mockResolvedValue([
      { ...application, message: "We would love to play" },
      { ...application, id: "invited", bandName: "Other Band", status: "invited", invitedAt: "2030-01-02T12:00:00Z" },
      { ...application, id: "accepted", bandName: "Confirmed Band", status: "accepted",
        invitedAt: "2030-01-03T12:00:00Z", respondedAt: "2030-01-04T12:00:00Z" },
    ]);
    await act(async () => { renderer = create(<PromoterGigsScreen {...props()} />); });
    await open("Open gig");
    expect(content()).toContain("Music");
    expect(content()).not.toContain("We would love to play");
    await swipe(30);
    expect(content()).toContain("Activity");
    expect(content()).not.toContain("We would love to play");
    await act(async () => {
      renderer?.root.findByProps({ accessibilityLabel: "Band, Applied, 20:00 - 20:45" }).props.onPress();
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
      { ...application, id: "accepted", bandName: "Confirmed band", status: "cancelled", statusBeforeCancellation: "accepted" },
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
    expect(content()).toContain("Gig cancelled at 12:00, 05/01/30");
    await act(async () => {
      renderer?.root.findByProps({ accessibilityLabel: "Pending band, Applied, 20:00 - 20:45" }).props.onPress();
    });
    expect(renderer?.root.findAllByProps({ title: "Invite Pending band" })).toHaveLength(0);
  });

  it("nests a decline update under its band without repeating the name", async () => {
    backend.marketplace.getApplications.mockResolvedValue([{
      ...application, status: "declined", invitedAt: "2030-01-02T12:00:00Z", respondedAt: "2030-01-03T12:00:00Z",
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
