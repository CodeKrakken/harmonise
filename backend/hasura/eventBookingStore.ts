import {
  isFinancialTerms,
  isObject,
  validateEvent,
  validateFinancialTerms,
} from "../../shared.functions";
import type {
  ConfirmedBooking,
  FinancialTerms,
  GigApplication,
  LiveEvent,
  PerformanceSlot,
  VenueAvailability,
  VenueBookingRequest,
} from "../../shared.types";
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
  | "edit_event"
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
const INVALID_DATA = "Hasura returned invalid booking data.";
const BOOKING_FIELDS = `
  id application_id event_id event_title slot_id slot_title
  promoter_id band_id band_name starts_at financial_terms confirmed_at
`;

function record(value: unknown): Record<string, unknown> {
  if (!isObject(value) || Array.isArray(value)) {
    throw new Error(INVALID_DATA);
  }

  return value;
}

function text(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error(INVALID_DATA);
  }

  return value;
}

function identifier(value: unknown): string {
  const result = text(value);

  if (!result.trim()) {
    throw new Error(INVALID_DATA);
  }

  return result;
}

function timestamp(value: unknown): string {
  const result = text(value);

  if (!Number.isFinite(Date.parse(result))) {
    throw new Error(INVALID_DATA);
  }

  return result;
}

function optionalTimestamp(value: unknown): string | undefined {
  return value === null ? undefined : timestamp(value);
}

function integer(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new Error(INVALID_DATA);
  }

  return value;
}

function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) {
    throw new Error(INVALID_DATA);
  }

  return value;
}

function terms(value: unknown): FinancialTerms {
  if (
    !isFinancialTerms(value) ||
    validateFinancialTerms(value).length > 0
  ) {
    throw new Error(INVALID_DATA);
  }

  return value;
}

function venueId(value: unknown): string | undefined {
  const venues = list(value);

  if (venues.length > 1) {
    throw new Error(INVALID_DATA);
  }

  return venues.length === 0
    ? undefined
    : identifier(record(venues[0]).venue_id);
}

function slotFromRow(value: unknown): PerformanceSlot {
  const row = record(value);
  const startTime = text(row.start_time);
  const status = row.status;

  if (
    !/^([01]\d|2[0-3]):[0-5]\d(?::00(?:\.0{1,6})?)?$/.test(startTime) ||
    (status !== "available" && status !== "filled" && status !== "cancelled")
  ) {
    throw new Error(INVALID_DATA);
  }

  return {
    id: identifier(row.id),
    title: text(row.title),
    genre: text(row.genre),
    startTime: startTime.slice(0, 5),
    durationMinutes: integer(row.duration_minutes),
    financialTerms: terms(row.financial_terms),
    status,
  };
}

function eventFromRow(value: unknown): LiveEvent {
  const row = record(value);
  const status = row.status;

  if (
    status !== "draft" && status !== "open" &&
    status !== "cancelled" && status !== "completed"
  ) {
    throw new Error(INVALID_DATA);
  }

  const venue = row.accepted_event_venues === undefined
    ? undefined
    : venueId(row.accepted_event_venues);
  const event: LiveEvent = {
    id: identifier(row.id),
    promoterId: identifier(row.promoter_id),
    title: text(row.title),
    description: text(row.description),
    startsAt: timestamp(row.starts_at),
    location: text(row.location),
    ...(venue ? { venueId: venue } : {}),
    ticketPricePence: integer(row.ticket_price_pence),
    capacity: integer(row.capacity),
    status,
    slots: list(row.performance_slots).map(slotFromRow),
  };

  if (validateEvent(event).length > 0) {
    throw new Error(INVALID_DATA);
  }

  return event;
}

function bookingFromRow(value: unknown): ConfirmedBooking {
  const row = record(value);
  const venue = row.event === undefined
    ? undefined
    : venueId(record(row.event).accepted_event_venues);

  return {
    id: identifier(row.id),
    applicationId: identifier(row.application_id),
    eventId: identifier(row.event_id),
    eventTitle: text(row.event_title),
    slotId: identifier(row.slot_id),
    slotTitle: text(row.slot_title),
    promoterId: identifier(row.promoter_id),
    bandId: identifier(row.band_id),
    bandName: text(row.band_name),
    ...(venue ? { venueId: venue } : {}),
    startsAt: timestamp(row.starts_at),
    financialTerms: terms(row.financial_terms),
    status: "confirmed",
    confirmedAt: timestamp(row.confirmed_at),
  };
}

function applicationFromRow(value: unknown): GigApplication {
  const row = record(value);
  const status = row.status;

  if (
    status !== "pending" && status !== "invited" &&
    status !== "accepted" && status !== "declined"
  ) {
    throw new Error(INVALID_DATA);
  }

  const invitedAt = optionalTimestamp(row.invited_at);
  const respondedAt = optionalTimestamp(row.responded_at);
  const bookings = list(row.confirmed_bookings).map(bookingFromRow);
  const booking = bookings[0];
  const application: GigApplication = {
    id: identifier(row.id),
    eventId: identifier(row.event_id),
    slotId: identifier(row.slot_id),
    bandId: identifier(row.band_id),
    bandName: text(row.band_name),
    message: text(row.message),
    status,
    createdAt: timestamp(row.created_at),
    ...(invitedAt ? { invitedAt } : {}),
    ...(respondedAt ? { respondedAt } : {}),
    ...(booking ? { booking } : {}),
  };
  const matches = booking &&
    booking.applicationId === application.id &&
    booking.eventId === application.eventId &&
    booking.slotId === application.slotId &&
    booking.bandId === application.bandId;
  const valid = status === "pending"
    ? !invitedAt && !respondedAt && !booking
    : status === "invited"
      ? !!invitedAt && !respondedAt && !booking
      : status === "accepted"
        ? !!invitedAt && !!respondedAt && !!matches
        : !!respondedAt && !booking;

  if (!valid || bookings.length > 1) {
    throw new Error(INVALID_DATA);
  }

  return application;
}

function venueRequestFromRow(value: unknown): VenueBookingRequest {
  const row = record(value);
  const status = row.status;
  const respondedAt = optionalTimestamp(row.responded_at);

  if (
    (status !== "pending" && status !== "accepted" && status !== "rejected") ||
    (status === "pending" ? !!respondedAt : !respondedAt)
  ) {
    throw new Error(INVALID_DATA);
  }

  return {
    id: identifier(row.id),
    eventId: identifier(row.event_id),
    eventTitle: text(row.event_title),
    venueId: identifier(row.venue_id),
    promoterId: identifier(record(row.event).promoter_id),
    promoterName: text(row.promoter_name),
    status,
    requestedAt: timestamp(row.requested_at),
    ...(respondedAt ? { respondedAt } : {}),
  };
}

function calendarDate(value: unknown): string {
  const result = text(value);
  const parsed = new Date(`${result}T00:00:00.000Z`);

  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(result) ||
    !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== result
  ) {
    throw new Error(INVALID_DATA);
  }

  return result;
}

function venueAvailabilityFromRow(value: unknown): VenueAvailability {
  const row = record(value);
  if (typeof row.calendar_enabled !== "boolean") {
    throw new Error(INVALID_DATA);
  }

  return {
    venueId: identifier(row.venue_id),
    calendarEnabled: row.calendar_enabled,
    availableDates: list(row.available_dates).map(calendarDate),
  };
}

function createEventBookingStore(client: HasuraClient) {
  async function getEvents(): Promise<LiveEvent[]> {
    const response = record(await client.request<unknown>(`
      query BookingEvents {
        events(order_by: {starts_at: asc}) {
          id promoter_id title description starts_at location
          ticket_price_pence capacity status
          accepted_event_venues { venue_id }
          performance_slots(order_by: {start_time: asc}) {
            id title genre start_time duration_minutes financial_terms status
          }
        }
      }
    `));
    return list(response.events).map(eventFromRow);
  }

  async function getApplications(): Promise<GigApplication[]> {
    const response = record(await client.request<unknown>(`
      query BookingApplications {
        gig_applications {
          id event_id slot_id band_id band_name message status
          created_at invited_at responded_at
          confirmed_bookings { ${BOOKING_FIELDS} }
        }
      }
    `));
    return list(response.gig_applications).map(applicationFromRow);
  }

  async function getConfirmedBookings(): Promise<ConfirmedBooking[]> {
    const response = record(await client.request<unknown>(`
      query ConfirmedBookings {
        confirmed_bookings { ${BOOKING_FIELDS} }
      }
    `));
    return list(response.confirmed_bookings).map(bookingFromRow);
  }

  async function getVenueRequests(): Promise<VenueBookingRequest[]> {
    const response = record(await client.request<unknown>(`
      query VenueRequests {
        venue_booking_requests(order_by: {requested_at: asc}) {
          id event_id event_title venue_id promoter_name status
          requested_at responded_at
          event { promoter_id }
        }
      }
    `));
    return list(response.venue_booking_requests).map(venueRequestFromRow);
  }

  async function getVenueAvailability(
    requestedVenueId: string,
  ): Promise<VenueAvailability> {
    const response = record(await client.request<unknown>(`
      query VenueAvailability($venueId: String!) {
        venue_availability_by_pk(venue_id: $venueId) {
          venue_id calendar_enabled available_dates
        }
      }
    `, { venueId: requestedVenueId }));

    if (response.venue_availability_by_pk === null) {
      return {
        venueId: requestedVenueId,
        calendarEnabled: false,
        availableDates: [],
      };
    }

    const availability = venueAvailabilityFromRow(
      response.venue_availability_by_pk,
    );
    if (availability.venueId !== requestedVenueId) {
      throw new Error(INVALID_DATA);
    }

    return availability;
  }

  async function getVenueAvailabilities(
    requestedVenueIds: string[],
  ): Promise<VenueAvailability[]> {
    if (requestedVenueIds.length === 0) {
      return [];
    }

    const response = record(await client.request<unknown>(`
      query VenueAvailabilities($venueIds: [String!]!) {
        venue_availability(where: {venue_id: {_in: $venueIds}}) {
          venue_id calendar_enabled available_dates
        }
      }
    `, { venueIds: requestedVenueIds }));
    const requestedIds = new Set(requestedVenueIds);
    const seenIds = new Set<string>();

    return list(response.venue_availability).map((value) => {
      const availability = venueAvailabilityFromRow(value);
      if (
        !requestedIds.has(availability.venueId) ||
        seenIds.has(availability.venueId)
      ) {
        throw new Error(INVALID_DATA);
      }
      seenIds.add(availability.venueId);
      return availability;
    });
  }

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

  async function edit(event: LiveEvent): Promise<void> {
    await mutateOne("edit_event", {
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
    getEvents,
    getApplications,
    getConfirmedBookings,
    getVenueRequests,
    getVenueAvailability,
    getVenueAvailabilities,
    publish,
    edit,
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
