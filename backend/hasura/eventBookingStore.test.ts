import { describe, expect, it, vi } from "vitest";

import type { HasuraClient } from "./hasuraClient";
import { createEventBookingStore } from "./eventBookingStore";
import type { GigDraftData, LiveEvent } from "../../shared.types";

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
    startTime: "19:30",
    durationMinutes: 45,
    financialTerms: { type: "fixed_fee", amountPence: 5000 },
    status: "available",
  }],
};

const applicationId = "44444444-4444-4444-8444-444444444444";
const secondApplicationId = "55555555-5555-4555-8555-555555555555";
const requestId = "77777777-7777-4777-8777-777777777777";
const timestamp = "2027-07-14T18:00:00+00:00";

const slotRow = {
  id: event.slots[0].id,
  title: "Opening",
  genre: "Soul",
  start_time: "19:30:00",
  duration_minutes: 45,
  financial_terms: { type: "fixed_fee", amountPence: 5000 },
  status: "available",
};

const eventRow = {
  id: event.id,
  promoter_id: "promoter",
  title: "Show",
  description: "Live",
  starts_at: event.startsAt,
  location: "London",
  ticket_price_pence: 1200,
  capacity: 100,
  status: "open",
  cancelled_at: null,
  status_before_cancellation: null,
  performance_slots: [slotRow],
};

const bookingRow = {
  id: "88888888-8888-4888-8888-888888888888",
  application_id: applicationId,
  event_id: event.id,
  event_title: "Show",
  slot_id: event.slots[0].id,
  promoter_id: "promoter",
  band_id: "band",
  band_name: "Band",
  starts_at: event.startsAt,
  financial_terms: slotRow.financial_terms,
  confirmed_at: timestamp,
  status: "confirmed",
  cancelled_venue_id: null,
  event: { accepted_event_venues: [{ venue_id: "venue" }] },
};

const applicationRow = {
  id: applicationId,
  event_id: event.id,
  band_id: "band",
  band_name: "Band",
  message: "We would love to play.",
  status: "pending",
  status_before_cancellation: null,
  created_at: timestamp,
  invited_at: null,
  responded_at: null,
  invitation: null,
  confirmed_bookings: [],
};

const venueRequestRow = {
  id: requestId,
  event_id: event.id,
  event_title: "Show",
  venue_id: "venue",
  promoter_name: "Promoter",
  status: "pending",
  status_before_cancellation: null,
  requested_at: timestamp,
  responded_at: null,
  event: { promoter_id: "promoter" },
};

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
  it("reads public events, slots and accepted venues", async () => {
    const { client, request } = createClient({
      events: [eventRow],
    });

    const result = await createEventBookingStore(client).getEvents();

    expect(result).toEqual([event]);
    expect(request.mock.calls[0][0]).toContain("accepted_event_venues");
    expect(request.mock.calls[0][0]).not.toContain("venue_booking_requests");
  });

  it("reads an empty incomplete draft without inventing user-entered values", async () => {
    const { client } = createClient({ events: [{
      id: event.id, promoter_id: "promoter", status: "draft",
      cancelled_at: null, status_before_cancellation: null, draft_data: {},
    }] });
    await expect(createEventBookingStore(client).getDrafts()).resolves.toMatchObject([{
      id: event.id, status: "draft",
      data: { title: "", description: "", dateParts: { day: "" }, slots: [] },
    }]);
  });

  it("reads a draft percentage slot with no basis selected", async () => {
    const slot = { id: "slot", status: "available", startTime: "", duration: "",
      arrangement: "percentage_ticket_revenue", fee: "", minimum: "", percentage: "25", basis: "" };
    const { client } = createClient({ events: [{
      id: event.id, promoter_id: "promoter", status: "draft",
      cancelled_at: null, status_before_cancellation: null, draft_data: { slots: [slot] },
    }] });
    await expect(createEventBookingStore(client).getDrafts())
      .resolves.toMatchObject([{ data: { slots: [slot] } }]);
  });

  it("writes incomplete draft data and publishes it using the same event id", async () => {
    const data: GigDraftData = {
      title: "Work in progress", description: "", startsAt: "",
      dateParts: { day: "", month: "", year: "", hour: "", minute: "" },
      yearCentury: "20", location: "", price: "", capacity: "", occurrence: "", slots: [],
    };
    const saved = createClient({ save_event_draft: [{ id: event.id }] });
    await createEventBookingStore(saved.client).saveDraft(event.id, data);
    expect(saved.request.mock.calls[0][1]).toEqual({
      args: { requested_event_id: event.id, requested_data: data },
    });
    const published = createClient({ publish_event_draft: [{ id: event.id }] });
    await createEventBookingStore(published.client).publishDraft(event);
    expect(published.request.mock.calls[0][1]).toMatchObject({
      args: { requested_event_id: event.id, event_title: event.title, requested_slots: event.slots },
    });
  });

  it("writes location atomically with a draft and reads the saved structured location", async () => {
    const data: GigDraftData = {
      title: "", description: "", startsAt: "",
      dateParts: { day: "", month: "", year: "", hour: "", minute: "" },
      yearCentury: "20", location: "Belfast Stage", price: "", capacity: "", occurrence: "", slots: [],
      locationDetails: { venueId: "venue", venueName: "Belfast Stage", city: "Belfast", postcode: "BT1 5GS",
        currencyCode: "GBP", currencySymbol: "£" },
    };
    const { client, request } = createClient({
      save_event_draft: [{ id: event.id }], location: [{ id: event.id }],
    });
    await createEventBookingStore(client).saveDraft(event.id, data);
    expect(request.mock.calls[0][0]).toContain("set_event_location");
    const variables = request.mock.calls[0][1];
    expect(variables?.location).toEqual({ requested_event_id: event.id, requested_venue_id: "venue",
      requested_city: "Belfast", requested_postcode: "BT1 5GS" });
    expect(variables?.args).not.toHaveProperty("requested_data.locationDetails");

    const saved = createClient({ events: [{
      id: event.id, promoter_id: "promoter", status: "draft", cancelled_at: null,
      status_before_cancellation: null, draft_data: {}, location_venue_id: "venue",
      location_venue_name: "Belfast Stage", city: "Belfast", postcode: "BT1 5GS",
      currency_code: "GBP", currency_symbol: "£",
    }] });
    await expect(createEventBookingStore(saved.client).getDrafts()).resolves.toMatchObject([
      { data: { locationDetails: data.locationDetails } },
    ]);
  });

  it("rejects malformed draft data and invitation offers", async () => {
    const draft = createClient({ events: [{
      id: event.id, promoter_id: "promoter", status: "draft",
      cancelled_at: null, status_before_cancellation: null, draft_data: { title: 7 },
    }] });
    await expect(createEventBookingStore(draft.client).getDrafts())
      .rejects.toThrow("Hasura returned invalid booking data.");
    const invitation = createClient({ gig_applications: [{
      ...applicationRow, status: "invited", invited_at: timestamp,
      invitation: { id: applicationId, event_id: event.id, slot_id: event.slots[0].id,
        offered_terms: { type: "percentage_ticket_revenue", percentage: 30, basis: "invalid" } },
    }] });
    await expect(createEventBookingStore(invitation.client).getApplications())
      .rejects.toThrow("Hasura returned invalid booking data.");
  });

  it.each([
    { type: "percentage_ticket_revenue", percentage: 30 },
    { type: "guaranteed_minimum_plus_percentage", minimumPence: 5000, percentage: 30 },
  ])("rejects published percentage terms without a basis", async (financialTerms) => {
    const { client } = createClient({ events: [{
      ...eventRow, performance_slots: [{ ...eventRow.performance_slots[0], financial_terms: financialTerms }],
    }] });
    await expect(createEventBookingStore(client).getEvents()).rejects.toThrow("Hasura returned invalid booking data.");
  });

  it("maps accepted venue relationships onto their events", async () => {
    const { client } = createClient({
      events: [{
        ...eventRow,
        accepted_event_venues: [{ venue_id: "venue" }],
      }],
    });

    await expect(createEventBookingStore(client).getEvents())
      .resolves.toEqual([{ ...event, venueId: "venue" }]);
  });

  it("reads an event without a venue or performance slots", async () => {
    const { client } = createClient({
      events: [{
        ...eventRow,
        performance_slots: [],
      }],
    });
    await expect(createEventBookingStore(client).getEvents())
      .resolves.toEqual([{ ...event, slots: [] }]);
  });

  it.each([
    ["draft", "filled"],
    ["cancelled", "cancelled"],
    ["completed", "available"],
  ] as const)("reads %s events with %s slots", async (status, slotStatus) => {
    const { client } = createClient({
      events: [{
        ...eventRow,
        status,
        cancelled_at: status === "cancelled" ? timestamp : null,
        status_before_cancellation: status === "cancelled" ? "open" : null,
        performance_slots: [{ ...slotRow, status: slotStatus }],
      }],
    });
    await expect(createEventBookingStore(client).getEvents())
      .resolves.toMatchObject([{
        status,
        slots: [{ status: slotStatus }],
      }]);
  });

  it("reads applications and their confirmed booking", async () => {
    const { client, request } = createClient({
      gig_applications: [
        applicationRow,
        {
          ...applicationRow,
          id: secondApplicationId,
          status: "invited",
          invited_at: timestamp,
          invitation: { id: secondApplicationId, event_id: event.id,
            slot_id: event.slots[0].id, offered_terms: slotRow.financial_terms },
        },
        {
          ...applicationRow,
          status: "accepted",
          invited_at: timestamp,
          responded_at: timestamp,
          invitation: { id: applicationId, event_id: event.id,
            slot_id: event.slots[0].id, offered_terms: slotRow.financial_terms },
          confirmed_bookings: [bookingRow],
        },
        {
          ...applicationRow,
          status: "declined",
          responded_at: timestamp,
        },
      ],
    });
    const result = await createEventBookingStore(client).getApplications();
    expect(result[0]).toEqual({
      id: applicationId,
      eventId: event.id,
      bandId: "band",
      bandName: "Band",
      message: "We would love to play.",
      status: "pending",
      createdAt: timestamp,
    });
    expect(result[1]).toMatchObject({
      status: "invited",
      invitedAt: timestamp,
    });
    expect(result[2]).toMatchObject({
      status: "accepted",
      booking: { venueId: "venue", bandId: "band" },
    });
    expect(result[3]).toMatchObject({
      status: "declined",
      respondedAt: timestamp,
    });
    expect(request.mock.calls[0][0])
      .toContain("accepted_event_venues");
    expect(request.mock.calls[0][0])
      .not.toContain("venue_booking_requests");
  });

  it("reads confirmed bookings even when no venue was booked", async () => {
    const { client, request } = createClient({
      confirmed_bookings: [{
        ...bookingRow,
        event: undefined,
      }],
    });
    await expect(createEventBookingStore(client).getConfirmedBookings())
      .resolves.toEqual([{
        id: bookingRow.id,
        applicationId,
        eventId: event.id,
        eventTitle: "Show",
        slotId: event.slots[0].id,
        promoterId: "promoter",
        bandId: "band",
        bandName: "Band",
        startsAt: event.startsAt,
        financialTerms: event.slots[0].financialTerms,
        status: "confirmed",
        confirmedAt: timestamp,
      }]);
    expect(request.mock.calls[0][0]).toContain("accepted_event_venues");
  });

  it("preserves cancellation history and the historical booking venue", async () => {
    const cancelledBooking = {
      ...bookingRow,
      status: "cancelled",
      cancelled_venue_id: "venue",
      event: { accepted_event_venues: [] },
    };
    const { client, request } = createClient({
      gig_applications: [{
        ...applicationRow,
        status: "cancelled",
        status_before_cancellation: "accepted",
        invited_at: timestamp,
        responded_at: timestamp,
        invitation: { id: applicationId, event_id: event.id,
          slot_id: event.slots[0].id, offered_terms: slotRow.financial_terms },
        confirmed_bookings: [cancelledBooking],
      }],
    });
    await expect(createEventBookingStore(client).getApplications()).resolves.toMatchObject([{
      status: "cancelled",
      statusBeforeCancellation: "accepted",
      booking: { status: "cancelled", venueId: "venue" },
    }]);
    expect(request.mock.calls[0][0]).toContain("cancelled_venue_id");
    expect(request.mock.calls[0][0]).toContain("accepted_event_venues");
  });

  it("reads a confirmed booking's accepted venue", async () => {
    const { client, request } = createClient({ confirmed_bookings: [bookingRow] });
    await expect(createEventBookingStore(client).getConfirmedBookings())
      .resolves.toMatchObject([{ status: "confirmed", venueId: "venue" }]);
    expect(request.mock.calls[0][0]).toContain("accepted_event_venues");
  });

  it("keeps cancelled bookings in history but not confirmed-booking results", async () => {
    const cancelled = {
      ...bookingRow, status: "cancelled", cancelled_venue_id: "venue",
      event: { accepted_event_venues: [] },
    };
    const store = createEventBookingStore(createClient({ confirmed_bookings: [cancelled] }).client);
    await expect(store.getConfirmedBookings()).resolves.toEqual([]);
    await expect(store.getBookingHistory()).resolves.toMatchObject([
      { status: "cancelled", venueId: "venue" },
    ]);
  });

  it("preserves cancelled venue requests and rejects invalid previous states", async () => {
    const cancelled = {
      ...venueRequestRow, status: "cancelled",
      status_before_cancellation: "accepted", responded_at: timestamp,
    };
    await expect(createEventBookingStore(createClient({
      venue_booking_requests: [cancelled],
    }).client).getVenueRequests()).resolves.toMatchObject([{
      status: "cancelled", statusBeforeCancellation: "accepted",
    }]);
    await expect(createEventBookingStore(createClient({
      venue_booking_requests: [{ ...cancelled, status_before_cancellation: "rejected" }],
    }).client).getVenueRequests()).rejects.toThrow("Hasura returned invalid booking data.");
  });

  it("calls the server-side cancellation mutation", async () => {
    const { client, request } = createClient({ cancel_event: [{ id: event.id }] });
    await createEventBookingStore(client).cancel(event.id);
    expect(request.mock.calls[0][0]).toContain("mutation cancel_event");
    expect(request.mock.calls[0][1]).toEqual({
      args: { requested_event_id: event.id },
    });
  });

  it("reads venue requests using their saved display names", async () => {
    const { client } = createClient({
      venue_booking_requests: [
        venueRequestRow,
        { ...venueRequestRow, status: "accepted", responded_at: timestamp },
        { ...venueRequestRow, status: "rejected", responded_at: timestamp },
      ],
    });
    const result = await createEventBookingStore(client).getVenueRequests();
    expect(result[0]).toEqual({
      id: requestId,
      eventId: event.id,
      eventTitle: "Show",
      venueId: "venue",
      promoterId: "promoter",
      promoterName: "Promoter",
      status: "pending",
      requestedAt: timestamp,
    });
    expect(result[1]).toMatchObject({
      status: "accepted",
      respondedAt: timestamp,
    });
    expect(result[2]).toMatchObject({ status: "rejected" });
  });

  it("reads a venue calendar or defaults an absent calendar to open dates", async () => {
    const { client, request } = createClient({
      venue_availability_by_pk: {
        venue_id: "venue",
        calendar_enabled: true,
        available_dates: ["2027-07-15"],
      },
    });
    await expect(createEventBookingStore(client).getVenueAvailability("venue"))
      .resolves.toEqual({
        venueId: "venue",
        calendarEnabled: true,
        availableDates: ["2027-07-15"],
      });
    expect(request.mock.calls[0][1]).toEqual({ venueId: "venue" });

    const absent = createClient({ venue_availability_by_pk: null });
    await expect(createEventBookingStore(absent.client)
      .getVenueAvailability("venue"))
      .resolves.toEqual({
        venueId: "venue",
        calendarEnabled: false,
        availableDates: [],
      });
  });

  it("reads availability calendars for the supplied venue profiles", async () => {
    const { client, request } = createClient({
      venue_availability: [{
        venue_id: "venue",
        calendar_enabled: true,
        available_dates: ["2027-07-15"],
      }],
    });

    await expect(createEventBookingStore(client)
      .getVenueAvailabilities(["venue", "other-venue"]))
      .resolves.toEqual([{
        venueId: "venue",
        calendarEnabled: true,
        availableDates: ["2027-07-15"],
      }]);
    expect(request.mock.calls[0][0]).toContain("venue_availability");
    expect(request.mock.calls[0][1]).toEqual({
      venueIds: ["venue", "other-venue"],
    });
  });

  it("does not query availability when no venue profiles exist", async () => {
    const { client, request } = createClient({});
    await expect(createEventBookingStore(client).getVenueAvailabilities([]))
      .resolves.toEqual([]);
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    { venue_availability: null },
    { venue_availability: [{ venue_id: "unrequested", calendar_enabled: false, available_dates: [] }] },
    { venue_availability: [
      { venue_id: "venue", calendar_enabled: false, available_dates: [] },
      { venue_id: "venue", calendar_enabled: false, available_dates: [] },
    ] },
    { venue_availability: [{ venue_id: "venue", calendar_enabled: "false", available_dates: [] }] },
    { venue_availability: [{ venue_id: "venue", calendar_enabled: true, available_dates: ["2027-02-30"] }] },
    { venue_availability: [{ venue_id: "venue", calendar_enabled: true, available_dates: ["not-a-date"] }] },
  ])("rejects malformed or unexpected venue availability data", async (response) => {
    await expect(createEventBookingStore(createClient(response).client)
      .getVenueAvailabilities(["venue"]))
      .rejects.toThrow("Hasura returned invalid booking data.");
  });

  it.each([
    { response: null, operation: "events" },
    { response: [], operation: "events" },
    { response: { events: null }, operation: "events" },
    { response: { events: [{ ...eventRow, id: " " }] }, operation: "events" },
    { response: { events: [{ ...eventRow, title: null }] }, operation: "events" },
    { response: { events: [{ ...eventRow, capacity: "100" }] }, operation: "events" },
    { response: { events: [{ ...eventRow, status: "unknown" }] }, operation: "events" },
    { response: { events: [{
      ...eventRow, status: "cancelled", status_before_cancellation: null, cancelled_at: timestamp,
    }] }, operation: "events" },
    { response: { events: [{
      ...eventRow, status: "open", status_before_cancellation: "draft", cancelled_at: null,
    }] }, operation: "events" },
    { response: { events: [{ ...eventRow, capacity: -1 }] }, operation: "events" },
    { response: { events: [{ ...eventRow, starts_at: "invalid" }] }, operation: "events" },
    { response: { events: [{ ...eventRow, performance_slots: null }] }, operation: "events" },
    { response: { events: [{
      ...eventRow, performance_slots: [{ ...slotRow, start_time: "19:30:15" }],
    }] }, operation: "events" },
    { response: { events: [{
      ...eventRow, performance_slots: [{ ...slotRow, status: "unknown" }],
    }] }, operation: "events" },
    { response: { events: [{
      ...eventRow, accepted_event_venues: [{ venue_id: "a" }, { venue_id: "b" }],
    }] }, operation: "events" },
    { response: { gig_applications: [{
      ...applicationRow, status: "accepted", invited_at: timestamp,
      responded_at: timestamp, confirmed_bookings: [],
    }] }, operation: "applications" },
    { response: { gig_applications: [{
      ...applicationRow, status: "accepted", invited_at: timestamp,
      responded_at: timestamp,
      confirmed_bookings: [{ ...bookingRow, band_id: "another-band" }],
    }] }, operation: "applications" },
    { response: { gig_applications: [{
      ...applicationRow, responded_at: timestamp,
    }] }, operation: "applications" },
    { response: { gig_applications: [{
      ...applicationRow, status: "unknown",
    }] }, operation: "applications" },
    { response: { gig_applications: [{
      ...applicationRow, status: "cancelled", status_before_cancellation: "declined",
    }] }, operation: "applications" },
    { response: { gig_applications: [{
      ...applicationRow, status: "accepted", invited_at: timestamp,
      responded_at: timestamp, confirmed_bookings: [bookingRow, bookingRow],
    }] }, operation: "applications" },
    { response: { confirmed_bookings: [{
      ...bookingRow, financial_terms: { type: "fixed_fee", amountPence: -1 },
    }] }, operation: "bookings" },
    { response: { confirmed_bookings: [{ ...bookingRow, event: null }] }, operation: "bookings" },
    { response: { confirmed_bookings: [{ ...bookingRow, status: "unknown" }] }, operation: "bookings" },
    { response: { confirmed_bookings: [{
      ...bookingRow, status: "confirmed", cancelled_venue_id: "venue",
    }] }, operation: "bookings" },
    { response: { venue_booking_requests: [{
      ...venueRequestRow, status: "accepted",
    }] }, operation: "requests" },
    { response: { venue_booking_requests: [{
      ...venueRequestRow, event: null,
    }] }, operation: "requests" },
  ] as const)("rejects malformed or inconsistent $operation data", async ({
    response,
    operation,
  }) => {
    const store = createEventBookingStore(createClient(response).client);
    const reads = {
      events: () => store.getEvents(),
      applications: () => store.getApplications(),
      bookings: () => store.getConfirmedBookings(),
      requests: () => store.getVenueRequests(),
    };
    const read = reads[operation];
    await expect(read()).rejects.toThrow("Hasura returned invalid booking data.");
  });

  it.each([
    {},
    { venue_availability_by_pk: { venue_id: "another", calendar_enabled: false, available_dates: [] } },
    { venue_availability_by_pk: { venue_id: "venue", calendar_enabled: true, available_dates: ["2027-02-30"] } },
  ])("rejects malformed availability instead of assuming open dates", async (response) => {
    const store = createEventBookingStore(createClient(response).client);
    await expect(store.getVenueAvailability("venue"))
      .rejects.toThrow("Hasura returned invalid booking data.");
  });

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

  it("edits event and slot details without sending an actor identity", async () => {
    const updated: LiveEvent = {
      ...event,
      title: "Updated show",
      slots: [{
        ...event.slots[0],
        id: "66666666-6666-4666-8666-666666666666",
      }],
    };
    const { client, request } = createClient({
      edit_event: [{ id: event.id }],
    });

    await createEventBookingStore(client).edit(updated);

    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0][0]).toContain("edit_event(args: $args)");
    expect(request.mock.calls[0][0]).toContain("$args: edit_event_args!");
    expect(request.mock.calls[0][1]).toEqual({
      args: {
        requested_event_id: event.id,
        event_title: updated.title,
        event_description: updated.description,
        event_starts_at: updated.startsAt,
        event_location: updated.location,
        event_ticket_price_pence: updated.ticketPricePence,
        event_capacity: updated.capacity,
        requested_slots: updated.slots,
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
      field: "apply_to_event",
      id: applicationId,
      args: { application_id: applicationId, requested_event_id: event.id, application_message: "hello" },
      execute: (store: ReturnType<typeof createEventBookingStore>) =>
        store.applyToGig(applicationId, event.id, "hello"),
    },
    {
      field: "invite_application",
      id: applicationId,
      args: { requested_application_id: applicationId },
      execute: (store: ReturnType<typeof createEventBookingStore>) =>
        store.invite(applicationId),
    },
    {
      field: "invite_to_slot",
      id: applicationId,
      args: {
        requested_application_id: applicationId, requested_slot_id: event.slots[0].id,
        requested_terms: { type: "percentage_ticket_revenue", percentage: 25, basis: "net" },
      },
      execute: (store: ReturnType<typeof createEventBookingStore>) =>
        store.inviteToSlot(applicationId, event.slots[0].id, { type: "percentage_ticket_revenue", percentage: 25, basis: "net" }),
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
        requested_dates: "{2027-07-15,2027-07-16}",
      },
    });
  });

  it("encodes empty availability and rejects invalid dates", async () => {
    const { client, request } = createClient({
      save_venue_availability: [{ venue_id: "venue" }],
    });
    const store = createEventBookingStore(client);

    await store.saveVenueAvailability("venue", false, []);
    expect(request.mock.calls[0][1]).toEqual({
      args: { requested_calendar_enabled: false, requested_dates: "{}" },
    });
    await expect(store.saveVenueAvailability("venue", true, ["2027-02-30"]))
      .rejects.toThrow("Enter valid availability dates.");
    expect(request).toHaveBeenCalledTimes(1);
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
