// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import type { LiveEvent } from "../../shared.types";
import type { HasuraClient } from "./hasuraClient";
import { createEventBookingStore } from "./eventBookingStore";

const event: LiveEvent = {
  id: "11111111-1111-4111-8111-111111111111",
  promoterId: "promoter",
  title: "Test show",
  description: "Test",
  startsAt: "2040-01-01T19:00:00Z",
  location: "Test",
  ticketPricePence: 0,
  capacity: 100,
  status: "open",
  slots: [{
    id: "22222222-2222-4222-8222-222222222222",
    startTime: "19:00",
    durationMinutes: 45,
    financialTerms: { type: "no_guarantee" },
    status: "available",
  }],
};
const application = "33333333-3333-4333-8333-333333333333";
const requestId = "44444444-4444-4444-8444-444444444444";

describe("marketplace cancellation test mutations", () => {
  it.each([
    ["publish_event", event.id, (s: ReturnType<typeof createEventBookingStore>) => s.publish(event),
      { requested_event_id: event.id, requested_slots: event.slots }],
    ["edit_event", event.id, (s: ReturnType<typeof createEventBookingStore>) => s.edit(event),
      { requested_event_id: event.id, requested_slots: event.slots }],
    ["complete_event", event.id, (s: ReturnType<typeof createEventBookingStore>) => s.complete(event.id),
      { requested_event_id: event.id }],
    ["cancel_event", event.id, (s: ReturnType<typeof createEventBookingStore>) => s.cancel(event.id),
      { requested_event_id: event.id }],
    ["apply_to_event", application, (s: ReturnType<typeof createEventBookingStore>) =>
      s.applyToGig(application, event.id, "hello"),
    { application_id: application, requested_event_id: event.id, application_message: "hello" }],
    ["invite_to_slot", application, (s: ReturnType<typeof createEventBookingStore>) =>
      s.inviteToSlot(application, event.slots[0].id, { type: "no_guarantee" }),
    { requested_application_id: application, requested_slot_id: event.slots[0].id,
      requested_terms: { type: "no_guarantee" } }],
    ["respond_to_invitation", application, (s: ReturnType<typeof createEventBookingStore>) =>
      s.respondToInvitation(application, "accept"), { requested_application_id: application, decision: "accept" }],
    ["decline_applications", application, (s: ReturnType<typeof createEventBookingStore>) =>
      s.declineMany([application]), { requested_application_ids: [application] }],
    ["request_venue", requestId, (s: ReturnType<typeof createEventBookingStore>) =>
      s.requestVenue(requestId, event.id, "venue"),
    { request_id: requestId, requested_event_id: event.id, requested_venue_id: "venue" }],
    ["respond_to_venue_request", requestId, (s: ReturnType<typeof createEventBookingStore>) =>
      s.respondToVenue(requestId, "reject"), { requested_request_id: requestId, decision: "reject" }],
  ])("routes %s only to the session-bound test function", async (field, id, action, args) => {
    const request = vi.fn(async (_query: string, _variables?: Record<string, unknown>) => ({ [field]: [{ id }] }));
    const client: HasuraClient = { request: async <Data,>(query: string, variables?: Record<string, unknown>) =>
      await request(query, variables) as Data };
    await action(createEventBookingStore(client, { testOnly: true }));
    expect(request).toHaveBeenCalledOnce();
    const [query, variables] = request.mock.calls[0];
    expect(query).toContain(`$args: test_${field}_args!`);
    expect(query).toContain(`${field}: test_${field}(args: $args)`);
    expect(variables).toEqual({ args: expect.objectContaining(args) });
    expect(JSON.stringify(variables)).not.toContain("hasura_session");
  });

  it("routes venue availability to the session-bound test function", async () => {
    const request = vi.fn(async (_query: string, _variables?: Record<string, unknown>) =>
      ({ save_venue_availability: [{ venue_id: "venue" }] }));
    const client: HasuraClient = { request: async <Data,>(query: string, variables?: Record<string, unknown>) =>
      await request(query, variables) as Data };
    await createEventBookingStore(client, { testOnly: true })
      .saveVenueAvailability("venue", true, ["2040-01-01"]);
    expect(request.mock.calls[0][0]).toContain("save_venue_availability: test_save_venue_availability(args: $args)");
    expect(request.mock.calls[0][1]).toEqual({
      args: { requested_calendar_enabled: true, requested_dates: "{2040-01-01}" },
    });
  });

  it("uses the existing read path and preserves write response validation", async () => {
    const request = vi.fn(async (query: string) =>
      query.includes("query BookingEvents") ? { events: [] } : { cancel_event: [] });
    const client: HasuraClient = { request: async <Data,>(query: string) => await request(query) as Data };
    const store = createEventBookingStore(client, { testOnly: true });
    await expect(store.getEvents()).resolves.toEqual([]);
    await expect(store.cancel(event.id)).rejects.toThrow("invalid booking response");
  });
});
