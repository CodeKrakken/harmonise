import { isObject } from "../../shared.functions";
import type { LiveEvent } from "../../shared.types";
import type { HasuraClient } from "./hasuraClient";

type PublishableEvent = Pick<
  LiveEvent,
  | "id"
  | "title"
  | "description"
  | "startsAt"
  | "location"
  | "ticketPricePence"
  | "capacity"
  | "slots"
>;

type Mutation =
  | "publish_event"
  | "complete_event"
  | "apply_to_slot"
  | "invite_application"
  | "respond_to_invitation"
  | "decline_applications"
  | "save_venue_availability"
  | "request_venue"
  | "respond_to_venue_request";

const INVALID_RESPONSE =
  "Hasura returned an invalid booking response. " +
  "The change may have succeeded; refresh before retrying.";

function createEventBookingStore(client: HasuraClient) {
  async function mutate(
    field: Mutation,
    args: Record<string, unknown>,
    key: "id" | "venue_id" = "id",
  ): Promise<string[]> {
    const response = await client.request<unknown>(
      `mutation ${field}($args: ${field}_args!) {
        ${field}(args: $args) {
          ${key}
        }
      }`,
      { args },
    );

    if (
      !isObject(response) ||
      !Array.isArray(response[field])
    ) {
      throw new Error(INVALID_RESPONSE);
    }

    return response[field].map((row: unknown) => {
      if (
        !isObject(row) ||
        typeof row[key] !== "string"
      ) {
        throw new Error(INVALID_RESPONSE);
      }

      return row[key];
    });
  }

  async function mutateOne(
    field: Mutation,
    args: Record<string, unknown>,
    expectedId: string,
    key: "id" | "venue_id" = "id",
  ): Promise<void> {
    const ids = await mutate(field, args, key);
    const expected = key === "id"
      ? expectedId.toLowerCase()
      : expectedId;
    const actual = key === "id"
      ? ids[0]?.toLowerCase()
      : ids[0];

    if (ids.length !== 1 || actual !== expected) {
      throw new Error(INVALID_RESPONSE);
    }
  }

  async function publish(event: PublishableEvent): Promise<void> {
    await mutateOne("publish_event", {
      requested_event_id: event.id,
      event_title: event.title,
      event_description: event.description,
      event_starts_at: event.startsAt,
      event_location: event.location,
      event_ticket_price_pence: event.ticketPricePence,
      event_capacity: event.capacity,
      requested_slots: event.slots,
    }, event.id);
  }

  async function complete(eventId: string): Promise<void> {
    await mutateOne("complete_event", {
      requested_event_id: eventId,
    }, eventId);
  }

  async function apply(
    applicationId: string,
    slotId: string,
    message: string,
  ): Promise<void> {
    await mutateOne("apply_to_slot", {
      application_id: applicationId,
      requested_slot_id: slotId,
      application_message: message,
    }, applicationId);
  }

  async function invite(applicationId: string): Promise<void> {
    await mutateOne("invite_application", {
      requested_application_id: applicationId,
    }, applicationId);
  }

  async function respondToInvitation(
    applicationId: string,
    decision: "accept" | "decline",
  ): Promise<void> {
    await mutateOne("respond_to_invitation", {
      requested_application_id: applicationId,
      decision,
    }, applicationId);
  }

  async function declineMany(applicationIds: string[]): Promise<void> {
    const ids = await mutate("decline_applications", {
      requested_application_ids: applicationIds,
    });
    const expected = new Set(
      applicationIds.map((id) => id.toLowerCase()),
    );
    const actual = new Set(ids.map((id) => id.toLowerCase()));

    if (
      ids.length !== expected.size ||
      actual.size !== expected.size ||
      [...expected].some((id) => !actual.has(id))
    ) {
      throw new Error(INVALID_RESPONSE);
    }
  }

  async function saveVenueAvailability(
    venueId: string,
    calendarEnabled: boolean,
    availableDates: string[],
  ): Promise<void> {
    await mutateOne("save_venue_availability", {
      requested_calendar_enabled: calendarEnabled,
      requested_dates: availableDates,
    }, venueId, "venue_id");
  }

  async function requestVenue(
    requestId: string,
    eventId: string,
    venueId: string,
  ): Promise<void> {
    await mutateOne("request_venue", {
      request_id: requestId,
      requested_event_id: eventId,
      requested_venue_id: venueId,
    }, requestId);
  }

  async function respondToVenue(
    requestId: string,
    decision: "accept" | "reject",
  ): Promise<void> {
    await mutateOne("respond_to_venue_request", {
      requested_request_id: requestId,
      decision,
    }, requestId);
  }

  return {
    publish,
    complete,
    apply,
    invite,
    respondToInvitation,
    declineMany,
    saveVenueAvailability,
    requestVenue,
    respondToVenue,
  };
}

export { createEventBookingStore };
