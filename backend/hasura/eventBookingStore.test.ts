import { describe, expect, it, vi } from "vitest";

import type { HasuraClient } from "./hasuraClient";
import { createEventBookingStore } from "./eventBookingStore";
import type { LiveEvent } from "../../shared.types";

const event: LiveEvent = {
  id: "11111111-1111-4111-8111-111111111111",
  promoterId: "promoter",
  title: "Show",
  description: "Live",
  startsAt: "2027-07-14T23:30:00.000Z",
  location: "London",
  ticketPricePence: 1200,
  capacity: 100,
  status: "open",
  slots: [{
    id: "33333333-3333-4333-8333-333333333333",
    title: "Opening",
    genre: "Soul",
    startTime: "19:30",
    durationMinutes: 45,
    financialTerms: { type: "fixed_fee", amountPence: 5000 },
    status: "available",
  }],
};

const applicationId = "44444444-4444-4444-8444-444444444444";
const secondApplicationId = "55555555-5555-4555-8555-555555555555";
const requestId = "77777777-7777-4777-8777-777777777777";

function createClient(response: unknown) {
  const request = vi.fn(async (
    _query: string,
    _variables?: Record<string, unknown>,
  ) => response);
  const client: HasuraClient = {
    request: async <Data,>(
      query: string,
      variables?: Record<string, unknown>,
    ): Promise<Data> => await request(query, variables) as Data,
  };
  return { client, request };
}

describe("createEventBookingStore", () => {
  it("publishes event and slot details without sending an actor identity", async () => {
    const { client, request } = createClient({
      publish_event: [{ id: event.id }],
    });
    const store = createEventBookingStore(client);

    await store.publish(event);

    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0][0]).toContain(
      "publish_event(args: $args)",
    );
    expect(request.mock.calls[0][0]).toContain(
      "$args: publish_event_args!",
    );
    expect(request.mock.calls[0][1]).toEqual({
      args: {
        requested_event_id: event.id,
        event_title: event.title,
        event_description: event.description,
        event_starts_at: event.startsAt,
        event_location: event.location,
        event_ticket_price_pence: event.ticketPricePence,
        event_capacity: event.capacity,
        requested_slots: event.slots,
      },
    });
  });

  it.each([
    {
      field: "complete_event",
      id: event.id,
      args: { requested_event_id: event.id },
      execute: (store: ReturnType<typeof createEventBookingStore>) =>
        store.complete(event.id),
    },
    {
      field: "apply_to_slot",
      id: applicationId,
      args: {
        application_id: applicationId,
        requested_slot_id: event.slots[0].id,
        application_message: "We would love to play.",
      },
      execute: (store: ReturnType<typeof createEventBookingStore>) =>
        store.apply(applicationId, event.slots[0].id, "We would love to play."),
    },
    {
      field: "invite_application",
      id: applicationId,
      args: { requested_application_id: applicationId },
      execute: (store: ReturnType<typeof createEventBookingStore>) =>
        store.invite(applicationId),
    },
    {
      field: "respond_to_invitation",
      id: applicationId,
      args: { requested_application_id: applicationId, decision: "accept" },
      execute: (store: ReturnType<typeof createEventBookingStore>) =>
        store.respondToInvitation(applicationId, "accept"),
    },
    {
      field: "request_venue",
      id: requestId,
      args: {
        request_id: requestId,
        requested_event_id: event.id,
        requested_venue_id: "venue",
      },
      execute: (store: ReturnType<typeof createEventBookingStore>) =>
        store.requestVenue(requestId, event.id, "venue"),
    },
    {
      field: "respond_to_venue_request",
      id: requestId,
      args: { requested_request_id: requestId, decision: "reject" },
      execute: (store: ReturnType<typeof createEventBookingStore>) =>
        store.respondToVenue(requestId, "reject"),
    },
  ])("calls $field with the required arguments", async ({
    field,
    id,
    args,
    execute,
  }) => {
    const { client, request } = createClient({ [field]: [{ id }] });
    await execute(createEventBookingStore(client));

    expect(request.mock.calls[0][0]).toContain(`${field}(args: $args)`);
    expect(request.mock.calls[0][0]).toContain(`$args: ${field}_args!`);
    expect(request.mock.calls[0][1]).toEqual({ args });
  });

  it("saves the signed-in venue's availability", async () => {
    const { client, request } = createClient({
      save_venue_availability: [{ venue_id: "venue" }],
    });
    const store = createEventBookingStore(client);

    await store.saveVenueAvailability(
      "venue", true, ["2027-07-15", "2027-07-16"],
    );

    expect(request.mock.calls[0][0])
      .toContain("save_venue_availability(args: $args)");
    expect(request.mock.calls[0][1]).toEqual({
      args: {
        requested_calendar_enabled: true,
        requested_dates: ["2027-07-15", "2027-07-16"],
      },
    });
  });

  it("requires the returned venue to match the signed-in venue", async () => {
    const { client } = createClient({
      save_venue_availability: [{ venue_id: "other-venue" }],
    });
    await expect(
      createEventBookingStore(client)
        .saveVenueAvailability("venue", false, []),
    ).rejects.toThrow("Hasura returned an invalid booking response.");
  });

  it("declines selected applications and validates every returned id", async () => {
    const { client, request } = createClient({
      decline_applications: [
        { id: secondApplicationId },
        { id: applicationId },
      ],
    });
    await createEventBookingStore(client).declineMany([
      applicationId, secondApplicationId, applicationId,
    ]);

    expect(request.mock.calls[0][0])
      .toContain("decline_applications(args: $args)");
    expect(request.mock.calls[0][1]).toEqual({
      args: {
        requested_application_ids: [
          applicationId, secondApplicationId, applicationId,
        ],
      },
    });
  });

  it("allows an empty bulk decline after server authorisation", async () => {
    const { client, request } = createClient({
      decline_applications: [],
    });
    await createEventBookingStore(client).declineMany([]);
    expect(request).toHaveBeenCalledOnce();
  });

  it("accepts PostgreSQL's lowercase form of a supplied UUID", async () => {
    const id = "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA";
    const { client } = createClient({
      complete_event: [{ id: id.toLowerCase() }],
    });
    await expect(createEventBookingStore(client).complete(id))
      .resolves.toBeUndefined();
  });

  it.each([
    null,
    {},
    { complete_event: null },
    { complete_event: [] },
    { complete_event: [{}] },
    { complete_event: [{ id: "another-event" }] },
    { complete_event: [{ id: event.id }, { id: event.id }] },
  ])("rejects malformed or incomplete mutation results", async (response) => {
    const { client } = createClient(response);
    await expect(createEventBookingStore(client).complete(event.id))
      .rejects.toThrow("The change may have succeeded; refresh before retrying.");
  });

  it.each([
    { rows: [{ id: applicationId }] },
    { rows: [{ id: applicationId }, { id: applicationId }] },
    { rows: [{ id: applicationId }, { id: "another-application" }] },
  ])("rejects an incomplete or inconsistent bulk result", async ({ rows }) => {
    const { client } = createClient({ decline_applications: rows });
    await expect(createEventBookingStore(client).declineMany([
      applicationId, secondApplicationId,
    ])).rejects.toThrow("Hasura returned an invalid booking response.");
  });

  it("propagates backend errors without reporting success", async () => {
    const failure = new Error("This event does not belong to you.");
    const client: HasuraClient = {
      request: async () => { throw failure; },
    };
    await expect(createEventBookingStore(client).complete(event.id))
      .rejects.toBe(failure);
  });
});
