import React, { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { GigApplication, LiveEvent, LocalAccount } from "../shared.types";
import type { createNativeBackend } from "./backend";
import { ApplyScreen } from "./ApplyScreen";
import { ApplicationsScreen } from "./ApplicationsScreen";

const navigation = vi.hoisted(() => ({ focused: true }));
vi.mock("@react-navigation/native", () => ({ useIsFocused: () => navigation.focused }));
vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ActivityIndicator: "ActivityIndicator", Button: "Button", ScrollView: "ScrollView",
  Text: "Text", TextInput: "TextInput", View: "View",
  StyleSheet: { create: (styles: object) => styles },
}));

const band: LocalAccount = { id: "band-1", username: "Band", email: "band@example.test", accountType: "band" };
const promoter: LocalAccount = { id: "promoter-1", username: "Promoter", email: "promoter@example.test", accountType: "promoter" };
const venue: LocalAccount = { id: "venue-1", username: "Venue", email: "venue@example.test", accountType: "venue" };
const event: LiveEvent = {
  id: "event-1", promoterId: promoter.id, title: "Live show", description: "Music",
  startsAt: "2030-07-01T18:00:00Z", location: "London", ticketPricePence: 1000, capacity: 100,
  status: "open", slots: [{
    id: "slot-1", startTime: "19:00", durationMinutes: 45,
    status: "available", financialTerms: { type: "fixed_fee", amountPence: 12500 },
  }],
};
const application: GigApplication = {
  id: "application-1", eventId: event.id, bandId: band.id, bandName: "The Band",
  message: "We play jazz", status: "pending", createdAt: "2030-01-01T12:00:00Z",
};
const invitation = (id = application.id, slotId = "slot-1") => ({
  id, eventId: event.id, slotId, offeredTerms: event.slots[0].financialTerms,
});
type Marketplace = ReturnType<typeof createNativeBackend>["marketplace"];
const marketplace = {
  getEvents: vi.fn<Marketplace["getEvents"]>(),
  getApplications: vi.fn<Marketplace["getApplications"]>(),
  applyToGig: vi.fn<Marketplace["applyToGig"]>(),
  inviteToSlot: vi.fn<Marketplace["inviteToSlot"]>(),
  respondToInvitation: vi.fn<Marketplace["respondToInvitation"]>(),
};
const onMarketplaceChanged = vi.fn();
const onMutationError = vi.fn();
const onViewBookings = vi.fn();
const onCancel = vi.fn();
let renderer: ReactTestRenderer | undefined;

beforeAll(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); });
beforeEach(() => {
  vi.resetAllMocks();
  navigation.focused = true;
  marketplace.getEvents.mockResolvedValue([event]);
  marketplace.getApplications.mockResolvedValue([]);
  marketplace.applyToGig.mockResolvedValue(undefined);
  marketplace.inviteToSlot.mockResolvedValue(undefined);
  marketplace.respondToInvitation.mockResolvedValue(undefined);
});
afterEach(async () => {
  if (renderer) await act(async () => { renderer?.unmount(); });
  renderer = undefined;
});

async function renderApply(account: LocalAccount = band): Promise<void> {
  await act(async () => {
    renderer = create(<ApplyScreen account={account} marketplace={marketplace} eventId={event.id}
      onMarketplaceChanged={onMarketplaceChanged} onMutationError={onMutationError} onCancel={onCancel} />);
  });
}
async function renderApplications(account: LocalAccount = band): Promise<void> {
  await act(async () => {
    renderer = create(<ApplicationsScreen account={account} marketplace={marketplace}
      onMarketplaceChanged={onMarketplaceChanged} onMutationError={onMutationError} onViewBookings={onViewBookings} />);
  });
}
async function press(title: string): Promise<void> {
  await act(async () => { renderer?.root.findByProps({ title }).props.onPress(); });
}
function content(): string { return JSON.stringify(renderer?.toJSON()); }

describe("band application submission", () => {
  it("shows gig details without slot terms, submits a message and refreshes application state", async () => {
    marketplace.applyToGig.mockImplementation(async () => { marketplace.getApplications.mockResolvedValue([application]); });
    await renderApply();
    expect(content()).toContain("Live show");
    expect(content()).toContain("London");
    expect(content()).not.toContain("Opening act");
    expect(content()).not.toContain("Jazz");
    expect(content()).not.toContain("Apply for a slot");
    expect(content()).toContain("19:00, Monday 01/07/30");
    expect(content()).not.toContain("19:00 - 19:45");
    expect(content()).not.toContain("Fixed fee £125");
    expect(content()).not.toContain("£125.00");
    await act(async () => {
      renderer?.root.findByProps({ accessibilityLabel: "Application message" }).props.onChangeText("  We play jazz  ");
    });
    await press("Submit");
    expect(marketplace.applyToGig).toHaveBeenCalledWith(expect.any(String), event.id, "We play jazz");
    expect(content()).toContain("Application submitted.");
    expect(content()).toContain("Application status: ");
    expect(content()).toContain("pending");
    expect(renderer?.root.findAllByProps({ title: "Submit" })).toHaveLength(0);
    expect(marketplace.getApplications).toHaveBeenCalledTimes(2);
    expect(onMarketplaceChanged).toHaveBeenCalledOnce();
  });

  it("does not show slot fees and offers Cancel without submitting", async () => {
    marketplace.getEvents.mockResolvedValue([{ ...event, slots: [{
      ...event.slots[0], financialTerms: { type: "fixed_fee", amountPence: 12505 },
    }] }]);
    await renderApply();
    expect(content()).not.toContain("Fixed fee £125.05");
    const buttons = renderer?.root.findByType("ScrollView").findAll((node) =>
      node.props.title === "Submit" || node.props.title === "Cancel") ?? [];
    expect(buttons.map((button) => button.props.title)).toEqual(["Submit", "Cancel"]);
    await press("Cancel");
    expect(onCancel).toHaveBeenCalledOnce();
    expect(marketplace.applyToGig).not.toHaveBeenCalled();
  });

  it("keeps the application draft when focus returns from the profile", async () => {
    const screen = () => <ApplyScreen account={band} marketplace={marketplace} eventId={event.id}
      onMarketplaceChanged={onMarketplaceChanged} onMutationError={onMutationError} onCancel={onCancel} />;
    await act(async () => { renderer = create(screen()); });
    await act(async () => { renderer?.root.findByProps({ accessibilityLabel: "Application message" }).props.onChangeText("My draft"); });
    navigation.focused = false;
    await act(async () => { renderer?.update(screen()); });
    navigation.focused = true;
    await act(async () => { renderer?.update(screen()); });
    expect(renderer?.root.findByProps({ accessibilityLabel: "Application message" }).props.value).toBe("My draft");
  });

  it.each(["pending", "invited", "accepted", "declined", "cancelled"] as const)(
    "prevents a duplicate application when the previous status is %s",
    async (status) => {
      marketplace.getApplications.mockResolvedValue([{ ...application, status }]);
      await renderApply();
      expect(content()).toContain("Already applied.");
      expect(renderer?.root.findAllByProps({ title: "Submit" })).toHaveLength(0);
      expect(marketplace.applyToGig).not.toHaveBeenCalled();
    },
  );

  it("prevents applying to a different slot in the same gig", async () => {
    marketplace.getApplications.mockResolvedValue([{ ...application, status: "invited", invitation: invitation(application.id, "another-slot") }]);
    await renderApply();
    expect(content()).toContain("Already applied.");
    expect(renderer?.root.findAllByProps({ title: "Submit" })).toHaveLength(0);
    expect(marketplace.applyToGig).not.toHaveBeenCalled();
  });

  it("allows applying when existing applications belong to another gig or band", async () => {
    marketplace.getApplications.mockResolvedValue([
      { ...application, eventId: "another-event" },
      { ...application, id: "other-band", bandId: "other-band" },
    ]);
    await renderApply();
    expect(renderer?.root.findByProps({ title: "Submit" })).toBeDefined();
    await press("Submit");
    expect(marketplace.applyToGig).toHaveBeenCalledWith(expect.any(String), event.id, "");
  });

  it.each([promoter, venue])("blocks $accountType access without requesting data", async (account) => {
    await renderApply(account);
    expect(content()).toContain("Only bands can apply");
    expect(marketplace.getEvents).not.toHaveBeenCalled();
  });

  it("shows loading, handles load failures and reports an unavailable gig", async () => {
    let reject: ((reason: Error) => void) | undefined;
    marketplace.getEvents.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    await renderApply();
    expect(renderer?.root.findByProps({ accessibilityLabel: "Loading gig" })).toBeDefined();
    expect(renderer?.root.findByProps({ title: "Cancel" })).toBeDefined();
    await act(async () => { reject?.(new Error("Events offline")); });
    expect(content()).toContain("Events offline");
    marketplace.getEvents.mockResolvedValueOnce([]);
    await press("Retry loading gig");
    expect(content()).toContain("details are unavailable");
    expect(renderer?.root.findAllByProps({ title: "Submit" })).toHaveLength(0);
  });

  it("prevents double submission and refreshes after a mutation error", async () => {
    let reject: ((reason: Error) => void) | undefined;
    let resolveReload: ((items: GigApplication[]) => void) | undefined;
    marketplace.getApplications.mockResolvedValueOnce([])
      .mockReturnValueOnce(new Promise((done) => { resolveReload = done; }));
    marketplace.applyToGig.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    await renderApply();
    const submit = renderer?.root.findByProps({ title: "Submit" }).props.onPress;
    await act(async () => { submit(); submit(); });
    expect(marketplace.applyToGig).toHaveBeenCalledOnce();
    expect(renderer?.root.findByProps({ accessibilityLabel: "Submitting application" })).toBeDefined();
    await act(async () => { reject?.(new Error("Network failed")); });
    expect(content()).toContain("Network failed");
    expect(content()).toContain("may have succeeded");
    expect(marketplace.getApplications).toHaveBeenCalledTimes(2);
    expect(onMarketplaceChanged).toHaveBeenCalledOnce();
    await act(async () => { submit(); });
    expect(marketplace.applyToGig).toHaveBeenCalledOnce();
    await act(async () => { resolveReload?.([application]); });
    await act(async () => { submit(); });
    expect(marketplace.applyToGig).toHaveBeenCalledOnce();
    expect(content()).toContain("Already applied.");
  });

  it("allows submission to an open gig without an available slot", async () => {
    marketplace.getEvents.mockResolvedValue([{ ...event, slots: [{ ...event.slots[0], status: "filled" }] }]);
    await renderApply();
    await press("Submit");
    expect(marketplace.applyToGig).toHaveBeenCalledWith(expect.any(String), event.id, "");
  });

  it("reports an application failure after leaving the screen", async () => {
    let reject: ((reason: Error) => void) | undefined;
    marketplace.applyToGig.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    await renderApply();
    await press("Submit");
    await act(async () => { renderer?.unmount(); });
    renderer = undefined;
    await act(async () => { reject?.(new Error("Connection lost")); });
    expect(onMutationError).toHaveBeenCalledWith(expect.stringContaining("Connection lost"));
    expect(onMarketplaceChanged).toHaveBeenCalledOnce();
  });
});

describe("applications and invitations", () => {
  it("limits promoter applications and invitations to the selected owned gig", async () => {
    const otherEvent = { ...event, id: "other-event", title: "Other own event" };
    const privateEvent = { ...event, id: "private-event", title: "Private event", promoterId: "other" };
    marketplace.getEvents.mockResolvedValue([event, otherEvent, privateEvent]);
    marketplace.getApplications.mockResolvedValue([
      application,
      { ...application, id: "invited", bandName: "Invited Band", bandId: "invited-band", status: "invited", invitation: invitation("invited"),
        invitedAt: "2030-01-02T12:00:00Z" },
      { ...application, id: "other", eventId: otherEvent.id, bandName: "Other event band" },
      { ...application, id: "private", eventId: privateEvent.id, bandName: "Private band" },
    ]);
    const screen = (view: "all" | "invitations") => <ApplicationsScreen account={promoter} marketplace={marketplace}
      eventId={event.id} view={view} onMarketplaceChanged={onMarketplaceChanged}
      onMutationError={onMutationError} onViewBookings={onViewBookings} />;
    await act(async () => { renderer = create(screen("all")); });
    expect(content()).toContain("The Band");
    expect(content()).toContain("Invited Band");
    expect(content()).not.toContain("Other event band");
    expect(content()).not.toContain("Private band");
    await act(async () => { renderer?.update(screen("invitations")); });
    expect(content()).toContain("Invited Band");
    expect(content()).not.toContain("The Band");
    expect(content()).not.toContain("Other event band");
  });

  it("presents promoter applications without removed details and keeps invite working", async () => {
    marketplace.getApplications.mockResolvedValue([application]);
    await act(async () => { renderer = create(<ApplicationsScreen account={promoter} marketplace={marketplace} view="applications"
      onMarketplaceChanged={onMarketplaceChanged} onMutationError={onMutationError} onViewBookings={onViewBookings} />); });
    const texts = renderer?.root.findAllByType("Text").map((node) => node.children.join("")) ?? [];
    expect(texts).toContain("19:00, Monday 01/07/30");
    expect(texts).toContain("London");
    expect(texts).not.toContain("19:00 - 19:45");
    expect(content()).not.toContain("Opening act");
    expect(content()).not.toContain("Jazz");
    expect(content()).not.toContain("Application status:");
    expect(content()).not.toContain("Slot terms:");
    expect(renderer?.root.findByProps({ title: "Invite The Band" }).props.accessibilityLabel)
      .toBe("Invite The Band for Live show");
    await press("Invite The Band");
    await press("Send invitation");
    expect(marketplace.inviteToSlot).toHaveBeenCalledWith(application.id, "slot-1", event.slots[0].financialTerms);
  });

  it("shows the promoter-specific empty message without changing band applications", async () => {
    const screen = (account: LocalAccount) => <ApplicationsScreen account={account} marketplace={marketplace} view="applications"
      onMarketplaceChanged={onMarketplaceChanged} onMutationError={onMutationError} onViewBookings={onViewBookings} />;
    await act(async () => { renderer = create(screen(promoter)); });
    expect(content()).toContain("No new applications");
    await act(async () => { renderer?.update(screen(band)); });
    expect(content()).toContain("No applications yet.");
  });

  it.each([band, promoter])("filters $accountType applications and invitation history", async (account) => {
    marketplace.getApplications.mockResolvedValue([
      application,
      { ...application, id: "invited", status: "invited", invitation: invitation("invited", "slot-2"), invitedAt: "2030-02-01T12:00:00Z", message: "Current invitation" },
      { ...application, id: "accepted", status: "accepted", invitation: invitation("accepted", "slot-3"), invitedAt: "2030-02-02T12:00:00Z", message: "Past invitation" },
      { ...application, id: "other", bandId: "other-band", eventId: "other-event", message: "Private application" },
    ]);
    const render = (view: "applications" | "invitations") =>
      <ApplicationsScreen account={account} marketplace={marketplace} view={view}
        onMarketplaceChanged={onMarketplaceChanged} onMutationError={onMutationError} onViewBookings={onViewBookings} />;
    await act(async () => { renderer = create(render("applications")); });
    expect(renderer?.root.findAllByType("Text").some((node) => node.children.join("") === "Applications")).toBe(false);
    expect(content()).toContain("We play jazz");
    expect(content()).not.toContain("Current invitation");
    expect(content()).not.toContain("Past invitation");
    expect(content()).not.toContain("Private application");

    await act(async () => { renderer?.update(render("invitations")); });
    expect(renderer?.root.findAllByType("Text").some((node) => node.children.join("") === "Invitations")).toBe(false);
    expect(content()).not.toContain("We play jazz");
    expect(content()).toContain("Current invitation");
    expect(content()).toContain("Past invitation");
    expect(content()).not.toContain("Private application");
    expect(marketplace.getApplications).toHaveBeenCalledOnce();
  });

  it("shows an invitations empty state when only applications exist", async () => {
    marketplace.getApplications.mockResolvedValue([application]);
    await act(async () => {
      renderer = create(<ApplicationsScreen account={band} marketplace={marketplace} view="invitations"
        onMarketplaceChanged={onMarketplaceChanged} onMutationError={onMutationError} onViewBookings={onViewBookings} />);
    });

    expect(content()).toContain("No invitations yet.");
    expect(content()).not.toContain("We play jazz");
  });

  it("omits the band label and formats invitation timestamps like event times", async () => {
    marketplace.getApplications.mockResolvedValue([{
      ...application, status: "accepted", invitedAt: "2030-07-01T18:05:00Z", respondedAt: "2030-07-02T00:01:00Z",
    }]);
    const render = (view: "applications" | "invitations" | "all") =>
      <ApplicationsScreen account={band} marketplace={marketplace} view={view}
        onMarketplaceChanged={onMarketplaceChanged} onMutationError={onMutationError} onViewBookings={onViewBookings} />;
    await act(async () => { renderer = create(render("invitations")); });
    const texts = renderer?.root.findAllByType("Text").map((node) => node.children.join("")) ?? [];
    expect(texts).toContain("Invited: 19:05, Monday 01/07/30");
    expect(texts).toContain("Responded: 01:01, Tuesday 02/07/30");
    expect(texts.some((text) => text.startsWith("Band:"))).toBe(false);
    await act(async () => { renderer?.update(render("all")); });
    expect((renderer?.root.findAllByType("Text").map((node) => node.children.join("")) ?? []))
      .toContain("Band: The Band");
  });

  it("shows loading, empty and retryable error states", async () => {
    let resolve: ((events: LiveEvent[]) => void) | undefined;
    marketplace.getEvents.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    await renderApplications();
    expect(renderer?.root.findByProps({ accessibilityLabel: "Loading applications" })).toBeDefined();
    await act(async () => { resolve?.([event]); });
    expect(content()).toContain("No applications yet.");

    navigation.focused = false;
    await act(async () => { renderer?.update(<ApplicationsScreen account={band} marketplace={marketplace}
      onMarketplaceChanged={onMarketplaceChanged} onMutationError={onMutationError} onViewBookings={onViewBookings} />); });
    marketplace.getApplications.mockRejectedValueOnce(new Error("Applications offline"));
    navigation.focused = true;
    await act(async () => { renderer?.update(<ApplicationsScreen account={band} marketplace={marketplace}
      onMarketplaceChanged={onMarketplaceChanged} onMutationError={onMutationError} onViewBookings={onViewBookings} />); });
    expect(content()).toContain("Applications offline");
    await press("Retry applications");
    expect(content()).toContain("No applications yet.");
  });

  it("blocks venues without loading any application data", async () => {
    await renderApplications(venue);
    expect(content()).toContain("Only bands and promoters");
    expect(marketplace.getApplications).not.toHaveBeenCalled();
  });

  it("shows a band's own pending applications and invitations", async () => {
    marketplace.getApplications.mockResolvedValue([
      application,
      { ...application, id: "invitation", status: "invited", invitation: invitation("invitation", "slot-2"), invitedAt: "2030-02-01T12:00:00Z" },
      { ...application, id: "other", bandId: "other-band", bandName: "Other Band" },
    ]);
    marketplace.getEvents.mockResolvedValue([{ ...event, slots: [...event.slots, { ...event.slots[0], id: "slot-2", title: "Headline" }] }]);
    await renderApplications();
    expect(content()).toContain("We play jazz");
    expect(content()).toContain("pending");
    expect(content()).toContain("invited");
    expect(content()).not.toContain("Other Band");
    expect(content()).not.toContain("Opening act");
    expect(content()).not.toContain("Headline");
    expect(content()).not.toContain("Jazz");
    expect(renderer?.root.findByProps({ title: "Accept invitation" }).props.accessibilityLabel)
      .toBe("Accept invitation for Live show, 19:00");
    expect(renderer?.root.findByProps({ title: "Decline invitation" })).toBeDefined();
  });

  it("shows only a promoter's applications and invites a pending applicant", async () => {
    const otherEvent = { ...event, id: "other-event", promoterId: "other-promoter", title: "Other event" };
    marketplace.getEvents.mockResolvedValue([event, otherEvent]);
    marketplace.getApplications.mockResolvedValue([application, { ...application, id: "other", eventId: otherEvent.id, bandName: "Other Band" }]);
    marketplace.inviteToSlot.mockImplementation(async () => {
      marketplace.getApplications.mockResolvedValue([{ ...application, status: "invited", invitation: invitation(), invitedAt: "2030-02-01T12:00:00Z" }]);
    });
    await renderApplications(promoter);
    expect(content()).toContain("The Band");
    expect(content()).toContain("We play jazz");
    expect(content()).not.toContain("Other Band");
    await press("Invite The Band");
    await press("Send invitation");
    expect(marketplace.inviteToSlot).toHaveBeenCalledWith(application.id, "slot-1", event.slots[0].financialTerms);
    expect(content()).toContain("Invitation sent to The Band.");
    expect(content()).toContain("invited");
    expect(marketplace.getEvents).toHaveBeenCalledTimes(2);
    expect(onMarketplaceChanged).toHaveBeenCalledOnce();
  });

  it("sends a promoter-selected net percentage deal rather than the slot's terms", async () => {
    marketplace.getApplications.mockResolvedValue([application]);
    await renderApplications(promoter);
    await press("Invite The Band");
    const option = renderer?.root.findByProps({ accessibilityLabel: "Offer %" });
    await act(async () => { option?.props.onPress(); });
    await act(async () => {
      renderer?.root.findByProps({ accessibilityLabel: "Offer percentage" }).props.onChangeText("30");
      renderer?.root.findByProps({ accessibilityLabel: "Offer net ticket revenue" }).props.onPress();
    });
    await press("Send invitation");
    expect(marketplace.inviteToSlot).toHaveBeenCalledWith(application.id, "slot-1", {
      type: "percentage_ticket_revenue", percentage: 30, basis: "net",
    });
  });

  it("offers a door split without asking for a fixed fee", async () => {
    marketplace.getApplications.mockResolvedValue([application]);
    await renderApplications(promoter);
    await press("Invite The Band");
    await act(async () => { renderer?.root.findByProps({ accessibilityLabel: "Offer Door split" }).props.onPress(); });
    expect(renderer?.root.findAllByProps({ accessibilityLabel: "Offer fee (GBP)" })).toHaveLength(0);
    await act(async () => {
      renderer?.root.findByProps({ accessibilityLabel: "Offer percentage" }).props.onChangeText("50");
      renderer?.root.findByProps({ accessibilityLabel: "Offer net ticket revenue" }).props.onPress();
    });
    await press("Send invitation");
    expect(marketplace.inviteToSlot).toHaveBeenCalledWith(application.id, "slot-1", {
      type: "door_split", bandPercentage: 50, basis: "net",
    });
  });

  it("offers no guarantee without requiring a percentage basis", async () => {
    marketplace.getApplications.mockResolvedValue([application]);
    await renderApplications(promoter);
    await press("Invite The Band");
    await act(async () => { renderer?.root.findByProps({ accessibilityLabel: "Offer No guarantee" }).props.onPress(); });
    expect(renderer?.root.findAllByProps({ accessibilityLabel: "Offer gross ticket revenue" })).toHaveLength(0);
    await press("Send invitation");
    expect(marketplace.inviteToSlot).toHaveBeenCalledWith(application.id, "slot-1", { type: "no_guarantee" });
  });

  it("requires gross or net when changing a fixed fee offer to a percentage", async () => {
    marketplace.getApplications.mockResolvedValue([application]);
    await renderApplications(promoter);
    await press("Invite The Band");
    await act(async () => {
      renderer?.root.findByProps({ accessibilityLabel: "Offer %" }).props.onPress();
    });
    await act(async () => {
      renderer?.root.findByProps({ accessibilityLabel: "Offer percentage" }).props.onChangeText("30");
    });
    await press("Send invitation");
    expect(content()).toContain("Choose gross or net ticket revenue.");
    expect(marketplace.inviteToSlot).not.toHaveBeenCalled();
    await act(async () => {
      renderer?.root.findByProps({ accessibilityLabel: "Offer gross ticket revenue" }).props.onPress();
    });
    await press("Send invitation");
    expect(marketplace.inviteToSlot).toHaveBeenCalledWith(application.id, "slot-1", {
      type: "percentage_ticket_revenue", percentage: 30, basis: "gross",
    });
  });

  it("shows the offered terms and refuses acceptance when they are unavailable", async () => {
    marketplace.getApplications.mockResolvedValue([{
      ...application, status: "invited", invitedAt: "2030-02-01T12:00:00Z",
      invitation: { ...invitation(), offeredTerms: { type: "percentage_ticket_revenue", percentage: 30, basis: "net" } },
    }]);
    await renderApplications();
    expect(content()).toContain("30% of net ticket revenue");
    marketplace.getApplications.mockResolvedValue([{
      ...application, status: "invited", invitedAt: "2030-02-01T12:00:00Z",
    }]);
    navigation.focused = false;
    await act(async () => { renderer?.update(<ApplicationsScreen account={band} marketplace={marketplace}
      onMarketplaceChanged={onMarketplaceChanged} onMutationError={onMutationError} />); });
    navigation.focused = true;
    await act(async () => { renderer?.update(<ApplicationsScreen account={band} marketplace={marketplace}
      onMarketplaceChanged={onMarketplaceChanged} onMutationError={onMutationError} />); });
    expect(content()).toContain("Invitation terms are unavailable");
    expect(renderer?.root.findAllByProps({ title: "Accept invitation" })).toHaveLength(0);
    expect(renderer?.root.findByProps({ title: "Decline invitation" })).toBeDefined();
  });

  it("does not offer a second invitation while one is active", async () => {
    marketplace.getApplications.mockResolvedValue([
      application,
      { ...application, id: "another", bandId: "band-2", status: "invited", invitation: invitation("another"), invitedAt: "2030-02-01T12:00:00Z" },
    ]);
    await renderApplications(promoter);
    expect(content()).toContain("No slots available for an invitation.");
    expect(renderer?.root.findAllByProps({ title: "Invite The Band" })).toHaveLength(0);
  });

  it.each(["accept", "decline"] as const)("lets a band %s an invitation and refreshes", async (decision) => {
    const invited: GigApplication = { ...application, status: "invited", invitation: invitation(), invitedAt: "2030-02-01T12:00:00Z" };
    marketplace.getApplications.mockResolvedValue([invited]);
    marketplace.respondToInvitation.mockImplementation(async () => {
      marketplace.getApplications.mockResolvedValue([{ ...invited, status: decision === "accept" ? "accepted" : "declined",
        respondedAt: "2030-02-02T12:00:00Z",
        ...(decision === "accept" ? { booking: {
          id: "booking-1", applicationId: application.id, eventId: event.id, eventTitle: event.title,
          slotId: "slot-1", promoterId: promoter.id, bandId: band.id,
          bandName: band.username, startsAt: event.startsAt, financialTerms: event.slots[0].financialTerms,
          status: "confirmed" as const, confirmedAt: "2030-02-02T12:00:00Z",
        } } : {}) }]);
      if (decision === "accept") marketplace.getEvents.mockResolvedValue([
        { ...event, slots: [{ ...event.slots[0], status: "filled" }] },
      ]);
    });
    await renderApplications();
    await press(`${decision === "accept" ? "Accept" : "Decline"} invitation`);
    expect(marketplace.respondToInvitation).toHaveBeenCalledWith(application.id, decision);
    expect(content()).toContain(decision === "accept" ? "Invitation accepted." : "Invitation declined.");
    expect(content()).toContain(decision === "accept" ? "accepted" : "declined");
    expect(marketplace.getEvents).toHaveBeenCalledTimes(2);
    expect(onMarketplaceChanged).toHaveBeenCalledOnce();
    if (decision === "accept") {
      expect(content()).not.toContain("Opening act");
      await press("View confirmed bookings");
      expect(onViewBookings).toHaveBeenCalledOnce();
    } else {
      expect(renderer?.root.findAllByProps({ title: "View confirmed bookings" })).toHaveLength(0);
    }
  });

  it("allows declining an invitation when event details are unavailable", async () => {
    marketplace.getEvents.mockResolvedValue([]);
    marketplace.getApplications.mockResolvedValue([{ ...application, status: "invited", invitation: invitation(), invitedAt: "2030-02-01T12:00:00Z" }]);
    await renderApplications();
    expect(content()).toContain("Event details unavailable");
    await press("Decline invitation");
    expect(marketplace.respondToInvitation).toHaveBeenCalledWith(application.id, "decline");
  });

  it("surfaces mutation failures and refreshes rather than claiming success", async () => {
    marketplace.getApplications.mockResolvedValue([{ ...application, status: "invited", invitation: invitation(), invitedAt: "2030-02-01T12:00:00Z" }]);
    marketplace.respondToInvitation.mockRejectedValueOnce(new Error("Invitation changed"));
    await renderApplications();
    await press("Accept invitation");
    expect(content()).toContain("Invitation changed");
    expect(content()).toContain("may have succeeded");
    expect(content()).not.toContain("Invitation accepted.");
    expect(marketplace.getApplications).toHaveBeenCalledTimes(2);
    expect(onMarketplaceChanged).toHaveBeenCalledOnce();
  });

  it("prevents repeated invitation actions while saving and reloading", async () => {
    let resolveInvite: (() => void) | undefined;
    let resolveReload: ((items: GigApplication[]) => void) | undefined;
    marketplace.getApplications.mockResolvedValueOnce([application])
      .mockReturnValueOnce(new Promise((done) => { resolveReload = done; }));
    marketplace.inviteToSlot.mockReturnValueOnce(new Promise((done) => { resolveInvite = done; }));
    await renderApplications(promoter);
    await press("Invite The Band");
    const invite = renderer?.root.findByProps({ title: "Send invitation" }).props.onPress;
    await act(async () => { invite(); invite(); });
    expect(marketplace.inviteToSlot).toHaveBeenCalledOnce();
    expect(renderer?.root.findByProps({ accessibilityLabel: "Updating invitation" })).toBeDefined();
    await act(async () => { resolveInvite?.(); });
    expect(renderer?.root.findByProps({ accessibilityLabel: "Loading applications" })).toBeDefined();
    expect(renderer?.root.findAllByProps({ title: "Invite The Band" })).toHaveLength(0);
    await act(async () => { invite(); });
    expect(marketplace.inviteToSlot).toHaveBeenCalledOnce();
    await act(async () => { resolveReload?.([{ ...application, status: "invited", invitation: invitation(), invitedAt: "2030-02-01T12:00:00Z" }]); });
    expect(content()).toContain("invited");
    await act(async () => { invite(); });
    expect(marketplace.inviteToSlot).toHaveBeenCalledOnce();
  });

  it("reports mutation failures if the user leaves while saving", async () => {
    let reject: ((reason: Error) => void) | undefined;
    marketplace.getApplications.mockResolvedValue([application]);
    marketplace.inviteToSlot.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    await renderApplications(promoter);
    await press("Invite The Band");
    await press("Send invitation");
    await act(async () => { renderer?.unmount(); });
    renderer = undefined;
    await act(async () => { reject?.(new Error("Connection lost")); });
    expect(onMutationError).toHaveBeenCalledWith(expect.stringContaining("Connection lost"));
    expect(onMarketplaceChanged).toHaveBeenCalledOnce();
  });

  it("reports failures when the screen remains mounted but loses focus", async () => {
    let reject: ((reason: Error) => void) | undefined;
    marketplace.getApplications.mockResolvedValue([application]);
    marketplace.inviteToSlot.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    await renderApplications(promoter);
    await press("Invite The Band");
    await press("Send invitation");
    navigation.focused = false;
    await act(async () => { renderer?.update(<ApplicationsScreen account={promoter} marketplace={marketplace}
      onMarketplaceChanged={onMarketplaceChanged} onMutationError={onMutationError} onViewBookings={onViewBookings} />); });
    await act(async () => { reject?.(new Error("Connection lost")); });
    expect(onMutationError).toHaveBeenCalledWith(expect.stringContaining("Connection lost"));
  });

  it("reports a failed mutation while its dashboard section is hidden and reloads on return", async () => {
    let reject: ((reason: Error) => void) | undefined;
    marketplace.getApplications.mockResolvedValue([application]);
    marketplace.inviteToSlot.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    await renderApplications(promoter);
    await press("Invite The Band");
    await press("Send invitation");
    await act(async () => { renderer?.update(<ApplicationsScreen account={promoter} marketplace={marketplace} active={false}
      onMarketplaceChanged={onMarketplaceChanged} onMutationError={onMutationError} onViewBookings={onViewBookings} />); });
    await act(async () => { reject?.(new Error("Connection lost")); });
    expect(onMutationError).toHaveBeenCalledWith(expect.stringContaining("Connection lost"));
    expect(onMarketplaceChanged).toHaveBeenCalledOnce();
    expect(marketplace.getApplications).toHaveBeenCalledOnce();
    await act(async () => { renderer?.update(<ApplicationsScreen account={promoter} marketplace={marketplace}
      onMarketplaceChanged={onMarketplaceChanged} onMutationError={onMutationError} onViewBookings={onViewBookings} />); });
    expect(marketplace.getApplications).toHaveBeenCalledTimes(2);
  });
});
