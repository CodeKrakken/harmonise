import {
  isFinancialTerms,
  isObject,
  validateEvent,
  validateFinancialTerms,
} from "../../shared.functions";
import type {
  ConfirmedBooking,
  EventLocation,
  FinancialTerms,
  GigApplication,
  GigDraft,
  GigDraftData,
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
  | "locationDetails"
  | "ticketPricePence"
  | "capacity"
  | "slots"
>;

type Mutation =
  | "publish_event"
  | "edit_event"
  | "save_event_draft"
  | "publish_event_draft"
  | "complete_event"
  | "cancel_event"
  | "apply_to_slot"
  | "apply_to_event"
  | "invite_application"
  | "invite_to_slot"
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
  id application_id event_id event_title slot_id
  promoter_id band_id band_name starts_at financial_terms confirmed_at status
  cancelled_venue_id
  event { accepted_event_venues { venue_id } }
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
    validateFinancialTerms(value).length > 0 ||
    ((value.type === "percentage_ticket_revenue" || value.type === "guaranteed_minimum_plus_percentage") &&
      value.basis !== "gross" && value.basis !== "net")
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
    startTime: startTime.slice(0, 5),
    durationMinutes: integer(row.duration_minutes),
    financialTerms: terms(row.financial_terms),
    status,
  };
}

function locationFromRow(row: Record<string, unknown>): EventLocation | undefined {
  if (row.city === undefined) return undefined;
  const city = text(row.city);
  const postcode = text(row.postcode);
  const selectedVenueId = row.location_venue_id === null ? undefined : identifier(row.location_venue_id);
  const selectedVenueName = row.location_venue_name === null ? undefined : text(row.location_venue_name);
  const currencyCode = row.currency_code === null ? undefined : text(row.currency_code);
  const currencySymbol = row.currency_symbol === null ? undefined : text(row.currency_symbol);
  const validPostcode = postcode === "" ||
    /^(?:GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$/i.test(postcode);
  if (!!selectedVenueId !== !!selectedVenueName || !!currencyCode !== !!currencySymbol ||
    (city === "") !== (postcode === "") || !validPostcode ||
    (!!city && (currencyCode !== "GBP" || currencySymbol !== "£"))) {
    throw new Error(INVALID_DATA);
  }
  return { city, postcode, ...(selectedVenueId ? { venueId: selectedVenueId, venueName: selectedVenueName } : {}),
    ...(currencyCode ? { currencyCode, currencySymbol } : {}) };
}

function eventFromRow(value: unknown): LiveEvent {
  const row = record(value);
  const status = row.status;
  const previous = row.status_before_cancellation;
  const cancelledAt = row.cancelled_at === null ? undefined : timestamp(row.cancelled_at);

  if (
    status !== "draft" && status !== "open" &&
    status !== "cancelled" && status !== "completed"
  ) {
    throw new Error(INVALID_DATA);
  }
  if (status === "cancelled"
    ? (previous !== "draft" && previous !== "open") || !cancelledAt
    : previous !== null || cancelledAt !== undefined) {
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
    ...(row.city === undefined ? {} : { locationDetails: locationFromRow(row) }),
    ...(venue ? { venueId: venue } : {}),
    ticketPricePence: integer(row.ticket_price_pence),
    capacity: integer(row.capacity),
    status,
    ...(cancelledAt ? { cancelledAt } : {}),
    ...(previous === "draft" || previous === "open"
      ? { statusBeforeCancellation: previous } : {}),
    slots: list(row.performance_slots).map(slotFromRow),
  };

  if (validateEvent(event).length > 0) {
    throw new Error(INVALID_DATA);
  }

  return event;
}

function draftFromRow(value: unknown): GigDraft {
  const row = record(value);
  const raw = record(row.draft_data);
  const date = raw.dateParts === undefined ? {} : record(raw.dateParts);
  const optionalText = (value: unknown) => value === undefined ? "" : text(value);
  const status = row.status;
  if (status !== "draft" && status !== "cancelled") throw new Error(INVALID_DATA);
  const cancelledAt = row.cancelled_at === null ? undefined : timestamp(row.cancelled_at);
  if (status === "cancelled" ? row.status_before_cancellation !== "draft" || !cancelledAt
    : row.status_before_cancellation !== null || cancelledAt !== undefined) throw new Error(INVALID_DATA);
  const slots: GigDraftData["slots"] = (raw.slots === undefined ? [] : list(raw.slots)).map((value) => {
    const slot = record(value);
    if (slot.status !== "available" && slot.status !== "filled" && slot.status !== "cancelled") throw new Error(INVALID_DATA);
    if (slot.arrangement !== "fixed_fee" && slot.arrangement !== "percentage_ticket_revenue" &&
      slot.arrangement !== "guaranteed_minimum_plus_percentage" && slot.arrangement !== "door_split" &&
      slot.arrangement !== "no_guarantee") throw new Error(INVALID_DATA);
    if (slot.basis !== "" && slot.basis !== "gross" && slot.basis !== "net") throw new Error(INVALID_DATA);
    return {
      id: identifier(slot.id), status: slot.status,
      startTime: text(slot.startTime), duration: text(slot.duration), arrangement: slot.arrangement,
      fee: text(slot.fee), minimum: text(slot.minimum), percentage: text(slot.percentage), basis: slot.basis,
    };
  });
  return {
    id: identifier(row.id), promoterId: identifier(row.promoter_id), status,
    ...(cancelledAt ? { cancelledAt } : {}),
    data: {
      title: optionalText(raw.title), description: optionalText(raw.description), startsAt: optionalText(raw.startsAt),
      dateParts: { day: optionalText(date.day), month: optionalText(date.month), year: optionalText(date.year),
        hour: optionalText(date.hour), minute: optionalText(date.minute) },
      yearCentury: raw.yearCentury === undefined ? "20" : text(raw.yearCentury),
      location: optionalText(raw.location), price: optionalText(raw.price),
      ...(row.city === undefined ? {} : { locationDetails: locationFromRow(row) }),
      capacity: optionalText(raw.capacity), occurrence: optionalText(raw.occurrence), slots,
    },
  };
}

function bookingFromRow(value: unknown): ConfirmedBooking {
  const row = record(value);
  const status = row.status;
  if (status !== "confirmed" && status !== "cancelled") {
    throw new Error(INVALID_DATA);
  }
  const activeVenue = row.event === undefined
    ? undefined
    : venueId(record(row.event).accepted_event_venues);
  const historicalVenue = row.cancelled_venue_id === null
    ? undefined
    : identifier(row.cancelled_venue_id);
  if (status === "confirmed" && historicalVenue) {
    throw new Error(INVALID_DATA);
  }
  const venue = status === "cancelled" ? historicalVenue : activeVenue;

  return {
    id: identifier(row.id),
    applicationId: identifier(row.application_id),
    eventId: identifier(row.event_id),
    eventTitle: text(row.event_title),
    slotId: identifier(row.slot_id),
    promoterId: identifier(row.promoter_id),
    bandId: identifier(row.band_id),
    bandName: text(row.band_name),
    ...(venue ? { venueId: venue } : {}),
    startsAt: timestamp(row.starts_at),
    financialTerms: terms(row.financial_terms),
    status,
    confirmedAt: timestamp(row.confirmed_at),
  };
}

function applicationFromRow(value: unknown): GigApplication {
  const row = record(value);
  const status = row.status;
  const previous = row.status_before_cancellation;

  if (
    status !== "pending" && status !== "invited" &&
    status !== "accepted" && status !== "declined" && status !== "cancelled"
  ) {
    throw new Error(INVALID_DATA);
  }
  if (status === "cancelled"
    ? previous !== "pending" && previous !== "invited" && previous !== "accepted"
    : previous !== null) {
    throw new Error(INVALID_DATA);
  }

  const invitedAt = optionalTimestamp(row.invited_at);
  const respondedAt = optionalTimestamp(row.responded_at);
  const invitationRow = row.invitation === null ? undefined : record(row.invitation);
  const invitation = invitationRow ? {
    id: identifier(invitationRow.id),
    eventId: identifier(invitationRow.event_id),
    slotId: identifier(invitationRow.slot_id),
    offeredTerms: terms(invitationRow.offered_terms),
  } : undefined;
  const bookings = list(row.confirmed_bookings).map(bookingFromRow);
  const booking = bookings[0];
  const application: GigApplication = {
    id: identifier(row.id),
    eventId: identifier(row.event_id),
    bandId: identifier(row.band_id),
    bandName: text(row.band_name),
    message: text(row.message),
    status,
    ...(previous === "pending" || previous === "invited" || previous === "accepted"
      ? { statusBeforeCancellation: previous } : {}),
    createdAt: timestamp(row.created_at),
    ...(invitedAt ? { invitedAt } : {}),
    ...(respondedAt ? { respondedAt } : {}),
    ...(invitation ? { invitation } : {}),
    ...(booking ? { booking } : {}),
  };
  const matches = booking &&
    booking.applicationId === application.id &&
    booking.eventId === application.eventId &&
    booking.slotId === application.invitation?.slotId &&
    booking.bandId === application.bandId;
  const effectiveStatus = status === "cancelled" ? previous : status;
  const valid = effectiveStatus === "pending"
    ? !invitation && !invitedAt && !respondedAt && !booking
    : effectiveStatus === "invited"
      ? !!invitation && !!invitedAt && !respondedAt && !booking
      : effectiveStatus === "accepted"
        ? !!invitation && !!invitedAt && !!respondedAt && !!matches &&
          booking?.status === (status === "cancelled" ? "cancelled" : "confirmed")
        : !!respondedAt && !booking && (invitedAt
          ? !!invitation : !invitation);

  if (!valid || bookings.length > 1 || (invitation &&
    (invitation.id !== application.id || invitation.eventId !== application.eventId))) {
    throw new Error(INVALID_DATA);
  }

  return application;
}

function venueRequestFromRow(value: unknown): VenueBookingRequest {
  const row = record(value);
  const status = row.status;
  const previous = row.status_before_cancellation;
  const respondedAt = optionalTimestamp(row.responded_at);

  if (
    (status !== "pending" && status !== "accepted" && status !== "rejected" &&
      status !== "cancelled") ||
    (status === "cancelled"
      ? previous !== "pending" && previous !== "accepted"
      : previous !== null) ||
    ((status === "cancelled" ? previous : status) === "pending"
      ? !!respondedAt : !respondedAt)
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
    ...(previous === "pending" || previous === "accepted"
      ? { statusBeforeCancellation: previous } : {}),
    requestedAt: timestamp(row.requested_at),
    ...(respondedAt ? { respondedAt } : {}),
  };
}

function isCalendarDate(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    return false;
  }

  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value;
}

function calendarDate(value: unknown): string {
  if (!isCalendarDate(value)) throw new Error(INVALID_DATA);
  return value;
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

function createEventBookingStore(client: HasuraClient, options: { testOnly?: boolean } = {}) {
  async function getEvents(): Promise<LiveEvent[]> {
    const response = record(await client.request<unknown>(`
      query BookingEvents {
        events(where: {draft_data: {_is_null: true}}, order_by: {starts_at: asc}) {
          id promoter_id title description starts_at location
          location_venue_id location_venue_name city postcode currency_code currency_symbol
          ticket_price_pence capacity status cancelled_at status_before_cancellation
          accepted_event_venues { venue_id }
          performance_slots(order_by: {start_time: asc}) {
            id start_time duration_minutes financial_terms status
          }
        }
      }
    `));
    return list(response.events).map(eventFromRow);
  }

  async function getDrafts(): Promise<GigDraft[]> {
    const response = record(await client.request<unknown>(`
      query BookingDrafts {
        events(where: {draft_data: {_is_null: false}}) {
          id promoter_id status cancelled_at status_before_cancellation draft_data
          location_venue_id location_venue_name city postcode currency_code currency_symbol
        }
      }
    `));
    return list(response.events).map(draftFromRow);
  }

  async function getApplications(): Promise<GigApplication[]> {
    const response = record(await client.request<unknown>(`
      query BookingApplications {
        gig_applications {
          id event_id band_id band_name message status status_before_cancellation
          created_at invited_at responded_at
          invitation { id event_id slot_id offered_terms }
          confirmed_bookings { ${BOOKING_FIELDS} }
        }
      }
    `));
    return list(response.gig_applications).map(applicationFromRow);
  }

  async function getBookingHistory(): Promise<ConfirmedBooking[]> {
    const response = record(await client.request<unknown>(`
      query ConfirmedBookings {
        confirmed_bookings { ${BOOKING_FIELDS} }
      }
    `));
    return list(response.confirmed_bookings).map(bookingFromRow);
  }

  async function getConfirmedBookings(): Promise<ConfirmedBooking[]> {
    return (await getBookingHistory()).filter((booking) => booking.status === "confirmed");
  }

  async function getVenueRequests(): Promise<VenueBookingRequest[]> {
    const response = record(await client.request<unknown>(`
      query VenueRequests {
        venue_booking_requests(order_by: {requested_at: asc}) {
          id event_id event_title venue_id promoter_name status status_before_cancellation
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
    const operation = options.testOnly ? `test_${field}` : field;
    const response = await client.request<unknown>(
      `mutation ${field}($args: ${operation}_args!) {
        ${options.testOnly ? `${field}: ` : ""}${operation}(args: $args) {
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
    location?: EventLocation,
  ): Promise<void> {
    let ids: string[];
    if (location) {
      const operation = options.testOnly ? `test_${field}` : field;
      const locationOperation = options.testOnly ? "test_set_event_location" : "set_event_location";
      const response = record(await client.request<unknown>(`
        mutation ${field}($args: ${operation}_args!, $location: ${locationOperation}_args!) {
          ${field}: ${operation}(args: $args) { ${key} }
          location: ${locationOperation}(args: $location) { id }
        }`, {
        args,
        location: { requested_event_id: expectedId, requested_venue_id: location.venueId ?? null,
          requested_city: location.city, requested_postcode: location.postcode },
      }));
      if (!Array.isArray(response[field]) || !Array.isArray(response.location) ||
        response.location.length !== 1 || record(response.location[0]).id !== expectedId) {
        throw new Error(INVALID_RESPONSE);
      }
      ids = response[field].map((row: unknown) => text(record(row)[key]));
    } else {
      ids = await mutate(field, args, key);
    }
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
    }, event.id, "id", event.locationDetails);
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
    }, event.id, "id", event.locationDetails);
  }

  async function saveDraft(id: string, data: GigDraftData): Promise<void> {
    const { locationDetails, ...draftData } = data;
    await mutateOne("save_event_draft", { requested_event_id: id, requested_data: draftData }, id, "id", locationDetails);
  }

  async function publishDraft(event: PublishableEvent): Promise<void> {
    await mutateOne("publish_event_draft", {
      requested_event_id: event.id,
      event_title: event.title,
      event_description: event.description,
      event_starts_at: event.startsAt,
      event_location: event.location,
      event_ticket_price_pence: event.ticketPricePence,
      event_capacity: event.capacity,
      requested_slots: event.slots,
    }, event.id, "id", event.locationDetails);
  }

  async function complete(eventId: string): Promise<void> {
    await mutateOne("complete_event", {
      requested_event_id: eventId,
    }, eventId);
  }

  async function cancel(eventId: string): Promise<void> {
    await mutateOne("cancel_event", {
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

  async function applyToGig(applicationId: string, eventId: string, message: string): Promise<void> {
    await mutateOne("apply_to_event", {
      application_id: applicationId,
      requested_event_id: eventId,
      application_message: message,
    }, applicationId);
  }

  async function inviteToSlot(applicationId: string, slotId: string, offeredTerms: FinancialTerms): Promise<void> {
    await mutateOne("invite_to_slot", {
      requested_application_id: applicationId,
      requested_slot_id: slotId,
      requested_terms: offeredTerms,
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
    if (!availableDates.every(isCalendarDate)) {
      throw new Error("Enter valid availability dates.");
    }
    await mutateOne("save_venue_availability", {
      requested_calendar_enabled: calendarEnabled,
      requested_dates: `{${availableDates.join(",")}}`,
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
    getDrafts,
    getApplications,
    getConfirmedBookings,
    getBookingHistory,
    getVenueRequests,
    getVenueAvailability,
    getVenueAvailabilities,
    publish,
    edit,
    saveDraft,
    publishDraft,
    complete,
    cancel,
    apply,
    applyToGig,
    invite,
    inviteToSlot,
    respondToInvitation,
    declineMany,
    saveVenueAvailability,
    requestVenue,
    respondToVenue,
  };
}

export { createEventBookingStore };
