import { useEffect, useState } from "react";

import { createApplicationStore } from "../../../backend/components/applicationStore/applicationStore";
import { createEventStore } from "../../../backend/components/eventStore/eventStore";
import { createProfileStore } from "../../../backend/components/profileStore/profileStore";
import { createReviewStore } from "../../../backend/components/reviewStore/reviewStore";
import { createTicketOrderStore } from "../../../backend/components/ticketOrderStore/ticketOrderStore";
import { createVenueBookingStore } from "../../../backend/components/venueBookingStore/venueBookingStore";
import {
  filterAvailableEvents,
  formatFinancialTerms,
  formatLondonEventTime,
} from "../../../shared.functions";
import { sampleProfiles } from "../../../shared.data";
import type {
  ConfirmedBooking,
  EventFilters,
  GigApplication,
  LocalAccount,
  LiveEvent,
  Profile,
  ReviewRatings,
  TicketType,
  VenueAvailability,
} from "../../../shared.types";
import { EventForm } from "../EventForm/EventForm";
import { TicketOrderForm } from "../TicketOrderForm/TicketOrderForm";
import { reviewFields } from "../reviewFields";

const eventStore = createEventStore(
  window.localStorage,
);
const applicationStore = createApplicationStore(
  window.localStorage,
);
const profileStore = createProfileStore(
  window.localStorage,
);
const reviewStore = createReviewStore(
  window.localStorage,
);
const ticketOrderStore = createTicketOrderStore(
  window.localStorage,
);
const venueBookingStore = createVenueBookingStore(
  window.localStorage,
);

type TicketTypeState = { status: "loaded"; types: TicketType[] } |
  { status: "error"; message: string };

function loadTicketTypes(): TicketTypeState {
  try {
    return { status: "loaded", types: ticketOrderStore.getAllTypes() };
  } catch (error) {
    return { status: "error", message: error instanceof Error ? error.message : "Could not load ticket types." };
  }
}

type ReviewTarget = {
  booking?: ConfirmedBooking;
  event: LiveEvent;
  revieweeId: string;
  revieweeName: string;
};

type EventsPageProps = {
  currentAccount?: LocalAccount;
  profiles?: Profile[];
  retentionRevision?: number;
};

function EventsPage({
  currentAccount,
  profiles = [],
  retentionRevision = 0,
}: EventsPageProps) {
  const [events, setEvents] = useState(
    () => eventStore.getAll(),
  );
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState("");
  const [filters, setFilters] = useState<EventFilters>({});
  const [applications, setApplications] = useState(
    () => applicationStore.getAll(),
  );
  const [reviews, setReviews] = useState(
    () => reviewStore.getAll(),
  );
  const [venueRequests, setVenueRequests] = useState(
    () => venueBookingStore.getAll(),
  );
  const [ticketOrders, setTicketOrders] = useState(
    () => ticketOrderStore.getAll(),
  );
  const [ticketTypes, setTicketTypes] = useState(loadTicketTypes);
  useEffect(() => {
    setTicketOrders(ticketOrderStore.getAll());
  }, [retentionRevision]);
  const [savedAvailability, setSavedAvailability] =
    useState<VenueAvailability>();
  const [newAvailabilityDate, setNewAvailabilityDate] =
    useState("");
  const [selectedApplicationIds, setSelectedApplicationIds] =
    useState<string[]>([]);
  const bookedSlots = new Set(
    applications
      .filter(
        (application) => application.status === "accepted",
      )
      .map(
        (application) =>
          `${application.eventId}:${application.slotId}`,
      ),
  );
  const eventsWithBookings = events.map((event) => ({
    ...event,
    slots: event.slots.map((slot) =>
      bookedSlots.has(`${event.id}:${slot.id}`)
        ? { ...slot, status: "filled" as const }
        : slot,
    ),
  }));
  const availableEvents = filterAvailableEvents(
    eventsWithBookings,
    filters,
  );
  const ticketOnlyEvents = eventsWithBookings.filter((event) =>
    event.status === "open" && Date.parse(event.startsAt) > Date.now() &&
    !event.slots.some((slot) => slot.status === "available"),
  );

  const allProfilesById = new Map(
    [...profileStore.getAll(), ...profiles]
      .map((profile) => [profile.id, profile]),
  );
  const allProfiles = [...allProfilesById.values()];
  const profilesById = new Map(
    [...sampleProfiles, ...allProfiles]
      .map((profile) => [profile.id, profile]),
  );
  const venuesById = new Map(
    [...sampleProfiles, ...allProfiles]
      .filter((profile) => profile.accountType === "venue")
      .map((profile) => [profile.id, profile]),
  );
  const venues = [...venuesById.values()];
  const registeredVenues = allProfiles.filter(
    (profile) => profile.accountType === "venue",
  );
  const venueAvailability =
    currentAccount?.accountType === "venue"
      ? savedAvailability?.venueId === currentAccount.id
        ? savedAvailability
        : venueBookingStore.getAvailability(currentAccount.id)
      : undefined;
  const promoterEvents =
    currentAccount?.accountType === "promoter"
      ? eventsWithBookings.filter(
          (event) =>
            event.promoterId === currentAccount.id,
        )
      : [];
  const promoterApplications =
    currentAccount?.accountType === "promoter"
      ? applicationStore.getByEventIds(
          promoterEvents.map((event) => event.id),
        )
      : [];
  const venueRequestsForAccount =
    currentAccount?.accountType === "venue"
      ? venueRequests.filter(
          (request) =>
            request.venueId === currentAccount.id,
        )
      : [];
  const bandInvitations =
    currentAccount?.accountType === "band"
      ? applications.filter(
          (application) =>
            application.bandId === currentAccount.id &&
            application.status === "invited",
        )
      : [];
  const confirmedBookings = applications.flatMap(
    (application) => {
      if (!application.booking) {
        return [];
      }

      const booking = { ...application.booking };
      delete booking.venueId;
      const venueBooking = venueBookingStore
        .getConfirmedForEvent(booking.eventId);

      return [{
        ...booking,
        ...(venueBooking
          ? { venueId: venueBooking.venueId }
          : {}),
      }];
    },
  );
  const visibleBookings = confirmedBookings.filter(
    (booking) =>
      currentAccount?.accountType === "band"
        ? booking.bandId === currentAccount.id
        : currentAccount?.accountType === "promoter"
          ? booking.promoterId === currentAccount.id
          : currentAccount?.accountType === "venue"
            ? booking.venueId === currentAccount.id
            : false,
  );
  const reviewTargets: ReviewTarget[] = currentAccount
    ? [...visibleBookings.flatMap((booking) => {
        const event = events.find(
          (item) => item.id === booking.eventId,
        );

        if (!event || event.status !== "completed" || Date.parse(event.startsAt) > Date.now()) {
          return [];
        }

        const revieweeIds =
          currentAccount.accountType === "band"
            ? [
                booking.promoterId,
                ...(booking.venueId ? [booking.venueId] : []),
              ]
            : [booking.bandId];

        return revieweeIds
          .filter(
            (revieweeId) =>
              !reviews.some(
                (review) =>
                  review.bookingId === booking.id &&
                  review.reviewerId === currentAccount.id &&
                  review.revieweeId === revieweeId,
              ),
          )
          .map((revieweeId) => ({
            booking,
            event,
            revieweeId,
            revieweeName:
              revieweeId === booking.bandId
                ? booking.bandName
                : profilesById.get(revieweeId)?.name ??
                  revieweeId,
          }));
      }), ...events.flatMap((event) => {
        if (event.status !== "completed" || Date.parse(event.startsAt) > Date.now()) return [];
        const request = venueRequests.find((item) =>
          item.eventId === event.id && item.status === "accepted" &&
          item.promoterId === event.promoterId && item.venueId === event.venueId);
        if (!request) return [];
        const revieweeId = currentAccount.accountType === "promoter" && currentAccount.id === event.promoterId
          ? request.venueId : currentAccount.accountType === "venue" && currentAccount.id === request.venueId
            ? event.promoterId : undefined;
        if (!revieweeId || reviews.some((review) => review.eventId === event.id &&
          review.reviewerId === currentAccount.id && review.revieweeId === revieweeId)) return [];
        return [{ event, revieweeId, revieweeName: profilesById.get(revieweeId)?.name ?? revieweeId }];
      })]
    : [];

  function publishEvent(
    promoterId: string,
    details: Omit<
      LiveEvent,
      "id" | "status" | "promoterId"
    >,
  ) {
    const event: LiveEvent = {
      ...details,
      promoterId,
      id: crypto.randomUUID(),
      status: "open",
    };

    try {
      eventStore.save(event);
      setEvents(eventStore.getAll());
      setCreating(false);
      setNotice("Event published.");
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "Event could not be published.",
      );
    }
  }

  function reserveTickets(
    event: LiveEvent,
    details: {
      attendeeName: string;
      attendeeEmail: string;
      quantity: number;
      ticketTypeId?: string;
    },
  ) {
    try {
      const order = ticketOrderStore.reserve({
        event,
        ...details,
      });
      setTicketOrders(ticketOrderStore.getAll());
      setNotice(
        `${order.quantity} ticket${
          order.quantity === 1 ? "" : "s"
        } reserved for ${event.title}. No payment was collected. ` +
          `Reservation total: £${(order.totalPence / 100).toFixed(2)}.`,
      );
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "Ticket reservation failed.",
      );
    }
  }

  function createTicketType(submission: React.FormEvent<HTMLFormElement>, event: LiveEvent, promoter: LocalAccount) {
    submission.preventDefault();
    const form = submission.currentTarget;
    const data = new FormData(form);
    try {
      ticketOrderStore.createType({
        event, promoter, name: String(data.get("name") ?? ""),
        description: String(data.get("description") ?? ""),
        pricePence: Math.round(Number(data.get("price")) * 100),
        quantity: Number(data.get("quantity")),
      });
      setTicketTypes(loadTicketTypes());
      form.reset();
      setNotice("Ticket type created.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Ticket type could not be created.");
    }
  }

  function renderTickets(event: LiveEvent) {
    if (ticketTypes.status !== "loaded") return null;
    const orders = ticketOrders.filter((order) => order.eventId === event.id);
    return <TicketOrderForm
      event={event}
      ticketTypes={ticketTypes.types.filter((type) => type.eventId === event.id)}
      orders={orders}
      reservedQuantity={orders.reduce((total, order) => total + order.quantity, 0)}
      onReserve={(details) => reserveTickets(event, details)}
    />;
  }

  function updateVenueAvailability(
    venue: LocalAccount,
    calendarEnabled: boolean,
    availableDates: string[],
  ) {
    try {
      const updated = venueBookingStore.saveAvailability(
        venue,
        calendarEnabled,
        availableDates,
      );
      setSavedAvailability(updated);
      setVenueRequests(venueBookingStore.getAll());
      setNotice("Venue availability updated.");
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "Venue availability could not be updated.",
      );
    }
  }

  function addVenueAvailabilityDate(
    event: React.FormEvent<HTMLFormElement>,
    venue: LocalAccount,
    availability: VenueAvailability,
  ) {
    event.preventDefault();
    updateVenueAvailability(
      venue,
      availability.calendarEnabled,
      [...availability.availableDates, newAvailabilityDate],
    );
    setNewAvailabilityDate("");
  }

  function removeVenueAvailabilityDate(
    venue: LocalAccount,
    date: string,
    availability: VenueAvailability,
  ) {
    updateVenueAvailability(
      venue,
      availability.calendarEnabled,
      availability.availableDates.filter(
        (availableDate) => availableDate !== date,
      ),
    );
  }

  function requestVenue(
    promoter: LocalAccount,
    event: LiveEvent,
    venueId: string,
  ) {
    try {
      const request = venueBookingStore.request({
        eventId: event.id,
        promoter,
        venueId,
      });
      setVenueRequests(venueBookingStore.getAll());
      setNotice(`Venue request sent for ${request.eventTitle}.`);
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "Venue request could not be sent.",
      );
    }
  }

  function respondToVenueRequest(
    venue: LocalAccount,
    requestId: string,
    decision: "accept" | "reject",
  ) {
    try {
      venueBookingStore.respond({
        requestId,
        venue,
        decision,
      });
      setVenueRequests(venueBookingStore.getAll());
      setEvents(eventStore.getAll());
      setNotice(
        decision === "accept"
          ? "Venue booking confirmed."
          : "Venue request rejected.",
      );
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "Venue request could not be updated.",
      );
    }
  }

  function completeEvent(
    promoter: LocalAccount,
    eventId: string,
  ) {
    try {
      eventStore.complete(eventId, promoter);
      setEvents(eventStore.getAll());
      setNotice("Event marked as completed.");
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "Event could not be completed.",
      );
    }
  }

  function submitReview(
    reviewer: LocalAccount,
    target: ReviewTarget,
    ratings: ReviewRatings,
    feedback: string,
  ) {
    try {
      reviewStore.submit({
        ...(target.booking ? { bookingId: target.booking.id } : { eventId: target.event.id }),
        reviewer,
        revieweeId: target.revieweeId,
        ratings,
        feedback,
      });
      setReviews(reviewStore.getAll());
      setNotice(
        `Review submitted for ${target.revieweeName}.`,
      );
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "Review could not be submitted.",
      );
    }
  }

  function applyForSlot(
    applicant: LocalAccount,
    event: LiveEvent,
    slot: LiveEvent["slots"][number],
  ) {
    try {
      applicationStore.submit({
        event,
        slot,
        applicant,
        message: "",
      });
      setApplications(applicationStore.getAll());
      setNotice(`Application sent for ${slot.title}.`);
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "Application could not be sent.",
      );
    }
  }

  function inviteApplication(
    promoter: LocalAccount,
    application: GigApplication,
    event: LiveEvent,
  ) {
    try {
      const invited = applicationStore.invite({
        applicationId: application.id,
        promoter,
        event,
      });
      setApplications(applicationStore.getAll());
      setNotice(`Invitation sent to ${invited.bandName}.`);
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "Invitation could not be sent.",
      );
    }
  }

  function declineApplication(
    promoter: LocalAccount,
    applicationId: string,
  ) {
    try {
      const declined = applicationStore.decline({
        applicationId,
        promoter,
        events,
      });
      setApplications(applicationStore.getAll());
      setSelectedApplicationIds((selected) =>
        selected.filter((id) => id !== applicationId),
      );
      setNotice(
        `Declined application from ${declined.bandName}.`,
      );
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "Application could not be declined.",
      );
    }
  }

  function declineSelectedApplications(
    promoter: LocalAccount,
  ) {
    try {
      applicationStore.declineMany({
        applicationIds: selectedApplicationIds,
        promoter,
        events,
      });
      setApplications(applicationStore.getAll());
      setSelectedApplicationIds([]);
      setNotice("Selected applications declined.");
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "Applications could not be declined.",
      );
    }
  }

  function respondToInvitation(
    band: LocalAccount,
    application: GigApplication,
    event: LiveEvent,
    slot: LiveEvent["slots"][number],
    decision: "accept" | "decline",
  ) {
    try {
      applicationStore.respondToInvitation({
        applicationId: application.id,
        band,
        event,
        decision,
      });
      setApplications(applicationStore.getAll());
      setNotice(
        decision === "accept"
          ? `Booking confirmed for ${slot.title}.`
          : `Invitation declined for ${slot.title}.`,
      );
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "Invitation response could not be saved.",
      );
    }
  }

  function toggleApplicationSelection(
    applicationId: string,
    selected: boolean,
  ) {
    setSelectedApplicationIds((current) =>
      selected
        ? [...current, applicationId]
        : current.filter((id) => id !== applicationId),
    );
  }

  return (
    <section className="events-page">
      <p className="eyebrow">Gigs and opportunities</p>
      <h1>Events</h1>
      <p className="lead">
        Find a gig or organise your own.
      </p>

      {currentAccount?.accountType === "promoter" ? (
        <button
          type="button"
          onClick={() => setCreating(!creating)}
        >
          {creating ? "Cancel" : "Create event"}
        </button>
      ) : (
        <p>
          {currentAccount
            ? ""
            : "Sign in with a promoter account to publish events."}
        </p>
      )}

      {notice && <p role="status">{notice}</p>}
      {ticketTypes.status === "error" && <>
        <p role="alert">{ticketTypes.message}</p>
        <button type="button" onClick={() => setTicketTypes(loadTicketTypes())}>Retry ticket types</button>
      </>}

      {creating &&
        currentAccount?.accountType === "promoter" && (
        <section aria-label="Create event">
          <h2>Publish an event</h2>
          <EventForm
            promoter={currentAccount}
            onSubmit={(details) =>
              publishEvent(currentAccount.id, details)
            }
          />
        </section>
      )}

      {currentAccount?.accountType === "promoter" && (
        <section aria-label="Event completion">
          <h2>Complete past events</h2>
          {promoterEvents.length === 0 ? (
            <p>No events to complete.</p>
          ) : (
            <ul>
              {promoterEvents.map((event) => (
                <li key={event.id}>
                  <strong>{event.title}</strong>
                  {event.status === "completed" ? (
                    <span>Completed</span>
                  ) : event.status === "open" &&
                    Date.parse(event.startsAt) <= Date.now() ? (
                    <button
                      type="button"
                      onClick={() =>
                        completeEvent(
                          currentAccount,
                          event.id,
                        )
                      }
                    >
                      Mark {event.title} complete
                    </button>
                  ) : (
                    <span>
                      {event.status === "cancelled"
                        ? "Cancelled"
                        : "Upcoming"}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {currentAccount?.accountType === "promoter" && (
        <section aria-label="Ticket reservations">
          <h2>Ticket reservations</h2>
          {promoterEvents.length === 0 ? (
            <p>Publish an event to start selling tickets.</p>
          ) : (
            <>
            <p>General admission remains available. Ticket-type quantities are maximums, not reserved allocations;
              all types share the event capacity.</p>
            <ul>
              {promoterEvents.map((event) => {
                const eventOrders = ticketOrders.filter(
                  (order) => order.eventId === event.id,
                );
                const reservedQuantity = eventOrders.reduce(
                  (total, order) => total + order.quantity,
                  0,
                );

                return (
                  <li key={event.id}>
                    <strong>{event.title}</strong>
                    {ticketTypes.status === "loaded" && <ul aria-label={`Ticket types for ${event.title}`}>
                      <li>General admission · £{(event.ticketPricePence / 100).toFixed(2)} ·{" "}
                        {Math.max(0, event.capacity - reservedQuantity)} remaining</li>
                      {ticketTypes.types.filter((type) => type.eventId === event.id).map((type) => {
                        const typeReserved = eventOrders.filter((order) => order.ticketTypeId === type.id)
                          .reduce((total, order) => total + order.quantity, 0);
                        return <li key={type.id}>
                          {type.name} · £{(type.pricePence / 100).toFixed(2)} ·{" "}
                          {Math.max(0, Math.min(type.quantity - typeReserved, event.capacity - reservedQuantity))} remaining
                          {type.description && <p>{type.description}</p>}
                        </li>;
                      })}
                    </ul>}
                    {ticketTypes.status === "loaded" && event.status === "open" &&
                      Date.parse(event.startsAt) > Date.now() && <form
                        aria-label={`Create ticket type for ${event.title}`}
                        onSubmit={(submission) => createTicketType(submission, event, currentAccount)}>
                        <label>Ticket name<input name="name" required /></label>
                        <label>Ticket description<textarea name="description" rows={3} /></label>
                        <label>Price (£)<input name="price" type="number" min="0" max="21474836.47" step="0.01" required /></label>
                        <label>Quantity available<input name="quantity" type="number" min="1" max="2147483647" step="1" required /></label>
                        <button type="submit">Create ticket type</button>
                      </form>}
                    <p>
                      Tickets reserved: {reservedQuantity}.{" "}
                      Orders: {eventOrders.length}. No payments
                      have been processed.
                    </p>
                    {eventOrders.length === 0 ? (
                      <p>No ticket reservations yet.</p>
                    ) : (
                      <ul>
                        {eventOrders.map((order) => (
                          <li key={order.id}>
                            {order.attendeeName === null ? "Attendee details removed" : <>
                              <strong>{order.attendeeName}</strong>
                              {" · "}
                              {order.attendeeEmail}
                            </>}
                            {" · "}
                            {order.ticketTypeName && <>{order.ticketTypeName}{" · "}</>}
                            {order.quantity} ticket
                            {order.quantity === 1 ? "" : "s"}
                            {" · £"}
                            {(order.totalPence / 100).toFixed(2)}
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
            </>
          )}
        </section>
      )}

      {currentAccount?.accountType === "promoter" && (
        <section aria-label="Venue bookings for your events">
          <h2>Venue bookings</h2>
          {promoterEvents.length === 0 ? (
            <p>No events to book venues for.</p>
          ) : (
            <ul>
              {promoterEvents.map((event) => {
                const eventRequests = venueRequests.filter(
                  (request) => request.eventId === event.id,
                );
                const activeRequest = eventRequests.find(
                  (request) =>
                    request.status === "pending" ||
                    request.status === "accepted",
                );
                const latestRequest =
                  eventRequests[eventRequests.length - 1];
                const confirmedRequest =
                  venueBookingStore.getConfirmedForEvent(
                    event.id,
                  );
                const requestableVenues =
                  registeredVenues.filter(
                    (profile) =>
                      venueBookingStore.isAvailableOn(
                        event,
                        profile.id,
                      ),
                  );

                return (
                  <li key={event.id}>
                    <strong>{event.title}</strong>
                    {activeRequest?.status === "pending" && (
                      <p>
                        Venue request pending with{" "}
                        {registeredVenues.find(
                          (profile) =>
                            profile.id === activeRequest.venueId,
                        )?.name ?? activeRequest.venueId}.
                      </p>
                    )}
                    {confirmedRequest && (
                      <p>
                        Venue booking confirmed with{" "}
                        {registeredVenues.find(
                          (profile) =>
                            profile.id === confirmedRequest.venueId,
                        )?.name ?? confirmedRequest.venueId}.
                      </p>
                    )}
                    {!activeRequest &&
                      latestRequest?.status === "rejected" && (
                      <p>Previous venue request rejected.</p>
                    )}
                    {!activeRequest &&
                      !event.venueId &&
                      event.status === "open" && (
                      registeredVenues.length === 0 ? (
                        <p>No registered venues available.</p>
                      ) : (
                        <form
                          onSubmit={(submitEvent) => {
                            submitEvent.preventDefault();
                            const formData = new FormData(
                              submitEvent.currentTarget,
                            );
                            requestVenue(
                              currentAccount,
                              event,
                              String(formData.get("venueId")),
                            );
                          }}
                        >
                          <label
                            htmlFor={`venue-request-${event.id}`}
                          >
                            Venue for {event.title}
                          </label>
                          <select
                            id={`venue-request-${event.id}`}
                            name="venueId"
                            required
                            defaultValue=""
                          >
                            <option value="">
                              Choose a venue
                            </option>
                            {requestableVenues.map((venue) => (
                              <option
                                key={venue.id}
                                value={venue.id}
                              >
                                {venue.name}
                              </option>
                            ))}
                          </select>
                          <button type="submit">
                            Request venue for {event.title}
                          </button>
                        </form>
                      )
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {currentAccount?.accountType === "venue" &&
        venueAvailability && (
        <section aria-label="Venue availability">
          <h2>Venue availability</h2>
          <label>
            <input
              type="checkbox"
              checked={venueAvailability.calendarEnabled}
              onChange={(change) =>
                updateVenueAvailability(
                  currentAccount,
                  change.target.checked,
                  venueAvailability.availableDates,
                )
              }
            />
            Use an availability calendar
          </label>
          {venueAvailability.calendarEnabled ? (
            <form
              onSubmit={(submitEvent) =>
                addVenueAvailabilityDate(
                  submitEvent,
                  currentAccount,
                  venueAvailability,
                )
              }
            >
              <label htmlFor="venue-available-date">
                Available date
              </label>
              <input
                id="venue-available-date"
                type="date"
                required
                value={newAvailabilityDate}
                onChange={(change) =>
                  setNewAvailabilityDate(change.target.value)
                }
              />
              <button type="submit">
                Add available date
              </button>
              {venueAvailability.availableDates.length > 0 && (
                <ul>
                  {venueAvailability.availableDates.map(
                    (date) => (
                      <li key={date}>
                        <time dateTime={date}>{date}</time>
                        <button
                          type="button"
                          aria-label={`Remove ${date} from availability`}
                          onClick={() =>
                            removeVenueAvailabilityDate(
                              currentAccount,
                              date,
                              venueAvailability,
                            )
                          }
                        >
                          Remove
                        </button>
                      </li>
                    ),
                  )}
                </ul>
              )}
            </form>
          ) : (
            <p>
              Promoters may request any event date.
            </p>
          )}
        </section>
      )}

      {currentAccount?.accountType === "venue" && (
        <section aria-label="Venue booking requests">
          <h2>Venue booking requests</h2>
          {venueRequestsForAccount.length === 0 ? (
            <p>No venue booking requests yet.</p>
          ) : (
            <ul>
              {venueRequestsForAccount.map((request) => {
                const event = events.find(
                  (item) => item.id === request.eventId,
                );

                return (
                  <li key={request.id}>
                    <strong>{request.eventTitle}</strong>
                    <p>
                      Requested by {request.promoterName}
                      {event
                        ? ` · ${formatLondonEventTime(event.startsAt)}`
                        : ""}
                    </p>
                    {event && (
                      <>
                        <p>{event.description}</p>
                        <p>
                          {event.location} · {event.capacity}{" "}
                          capacity · £
                          {(event.ticketPricePence / 100)
                            .toFixed(2)} tickets
                        </p>
                        <ul>
                          {event.slots.map((slot) => (
                            <li key={slot.id}>
                              {slot.title} · {slot.genre} ·{" "}
                              {slot.startTime} ·{" "}
                              {formatFinancialTerms(
                                slot.financialTerms,
                              )}
                            </li>
                          ))}
                        </ul>
                      </>
                    )}
                    <p>
                      {request.status === "pending"
                        ? "Pending"
                        : request.status === "accepted"
                          ? "Accepted"
                          : "Rejected"}
                    </p>
                    {request.status === "pending" && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            respondToVenueRequest(
                              currentAccount,
                              request.id,
                              "accept",
                            )
                          }
                        >
                          Accept venue request for{" "}
                          {request.eventTitle}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            respondToVenueRequest(
                              currentAccount,
                              request.id,
                              "reject",
                            )
                          }
                        >
                          Reject venue request for{" "}
                          {request.eventTitle}
                        </button>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      <section aria-label="Gig filters">
        <h2>Find a gig</h2>
        <label htmlFor="filter-location">
          Filter by location
        </label>
        <input
          id="filter-location"
          value={filters.location ?? ""}
          onChange={(change) =>
            setFilters({
              ...filters,
              location: change.target.value,
            })
          }
        />
        <label htmlFor="filter-genre">
          Filter by genre
        </label>
        <input
          id="filter-genre"
          value={filters.genre ?? ""}
          onChange={(change) =>
            setFilters({
              ...filters,
              genre: change.target.value,
            })
          }
        />
        <label htmlFor="filter-date">
          Filter by date
        </label>
        <input
          id="filter-date"
          type="date"
          value={filters.date ?? ""}
          onChange={(change) =>
            setFilters({
              ...filters,
              date: change.target.value,
            })
          }
        />
      </section>

      <section aria-label="Event listings">
        <h2>Available gigs</h2>
        {availableEvents.length === 0 ? (
          <p>
            {events.length === 0
              ? "No events published yet."
              : "No available gigs match your filters."}
          </p>
        ) : (
          <div className="event-list">
            {availableEvents.map((event) => {
              const venue = venues.find(
                (profile) =>
                  profile.id === event.venueId,
              );

              return (
                <article
                  className="event-card"
                  key={event.id}
                >
                  <p className="eyebrow">
                    {event.status}
                  </p>
                  <h3>{event.title}</h3>
                  <p>{event.description}</p>
                  <p>
                    {formatLondonEventTime(event.startsAt)}
                  </p>
                  <p>{event.location}</p>
                  <p>
                    {venue
                      ? venue.name
                      : "No venue booked through Harmonise"}
                  </p>
                  <p>
                    £{(event.ticketPricePence / 100)
                      .toFixed(2)} {ticketTypes.status === "loaded" &&
                        ticketTypes.types.some((type) => type.eventId === event.id)
                        ? "general admission" : "tickets"} · {event.capacity} capacity
                  </p>
                  <ul>
                    {event.slots.map((slot) => {
                      const bandApplication =
                        currentAccount?.accountType === "band"
                          ? applications.find(
                              (application) =>
                                application.eventId === event.id &&
                                application.slotId === slot.id &&
                                application.bandId ===
                                  currentAccount.id,
                            )
                          : undefined;

                      return (
                        <li key={slot.id}>
                          <span>
                            {slot.title} · {slot.genre} ·{" "}
                            {slot.startTime} ·{" "}
                            {formatFinancialTerms(
                              slot.financialTerms,
                            )}
                          </span>
                          {currentAccount?.accountType ===
                            "band" &&
                            slot.status === "available" &&
                            (bandApplication ? (
                              <span>
                                {bandApplication.status === "pending"
                                  ? "Application pending"
                                  : bandApplication.status === "invited"
                                    ? "Invitation sent"
                                    : "Application declined"}
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  applyForSlot(
                                    currentAccount,
                                    event,
                                    slot,
                                  )
                                }
                              >
                                Apply for {slot.title}
                              </button>
                            ))}
                        </li>
                      );
                    })}
                  </ul>
                  {renderTickets(event)}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {ticketOnlyEvents.length > 0 && <section aria-label="Tickets for events without open slots">
        <h2>Tickets for events without open slots</h2>
        <p>These events have no available performance slots. Gig filters do not apply here.</p>
        {ticketOnlyEvents.map((event) => <article key={event.id} className="event-card">
          <h3>{event.title}</h3>
          <p>{formatLondonEventTime(event.startsAt)} · {event.location}</p>
          {renderTickets(event)}
        </article>)}
      </section>}

      {currentAccount?.accountType === "promoter" && (
        <section aria-label="Applications to your events">
          <h2>Applications to your events</h2>
          {promoterApplications.length === 0 ? (
            <p>No applications received yet.</p>
          ) : (
            <>
              <button
                type="button"
                disabled={selectedApplicationIds.length === 0}
                onClick={() =>
                  declineSelectedApplications(currentAccount)
                }
              >
                Decline selected applications (
                {selectedApplicationIds.length})
              </button>
              <ul>
                {promoterApplications.map((application) => {
                  const event = promoterEvents.find(
                    (item) =>
                      item.id === application.eventId,
                  );
                  const slot = event?.slots.find(
                    (item) => item.id === application.slotId,
                  );

                  if (!event || !slot) {
                    return (
                      <li
                        key={application.id}
                        role="alert"
                      >
                        This application refers to an
                        unavailable event or performance
                        slot.
                      </li>
                    );
                  }

                  const invitationPending =
                    promoterApplications.some(
                      (item) =>
                        item.status === "invited" &&
                        item.eventId === event.id &&
                        item.slotId === slot.id,
                    );
                  const canInvite =
                    application.status === "pending" &&
                    event.status === "open" &&
                    slot.status === "available" &&
                    !invitationPending;

                  return (
                    <li key={application.id}>
                      <strong>{application.bandName}</strong>
                      <span>
                        {" "}applied for {slot.title} at{" "}
                        {event.title}
                      </span>
                      <p>
                        {application.status === "pending"
                          ? "Pending"
                          : application.status === "invited"
                            ? "Invitation sent"
                            : application.status === "accepted"
                              ? "Booking confirmed"
                              : "Declined"}
                      </p>
                      {application.message && (
                        <p>{application.message}</p>
                      )}
                      <time dateTime={application.createdAt}>
                        {new Date(application.createdAt)
                          .toLocaleDateString("en-GB")}
                      </time>
                      {application.status === "pending" && (
                        <>
                          <label>
                            <input
                              type="checkbox"
                              checked={selectedApplicationIds
                                .includes(application.id)}
                              onChange={(change) =>
                                toggleApplicationSelection(
                                  application.id,
                                  change.target.checked,
                                )
                              }
                            />
                            Select application from{" "}
                            {application.bandName} for{" "}
                            {slot.title}
                          </label>
                          {canInvite && (
                            <button
                              type="button"
                              onClick={() =>
                                inviteApplication(
                                  currentAccount,
                                  application,
                                  event,
                                )
                              }
                            >
                              Invite {application.bandName} for{" "}
                              {slot.title}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              declineApplication(
                                currentAccount,
                                application.id,
                              )
                            }
                          >
                            Decline {application.bandName} application
                          </button>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </section>
      )}

      {currentAccount?.accountType === "band" && (
        <section aria-label="Invitations">
          <h2>Invitations</h2>
          {bandInvitations.length === 0 ? (
            <p>No invitations received yet.</p>
          ) : (
            <ul>
              {bandInvitations.map((application) => {
                const event = eventsWithBookings.find(
                  (item) => item.id === application.eventId,
                );
                const slot = event?.slots.find(
                  (item) => item.id === application.slotId,
                );

                if (!event || !slot) {
                  return (
                    <li
                      key={application.id}
                      role="alert"
                    >
                      This invitation refers to an
                      unavailable event or performance
                      slot.
                    </li>
                  );
                }

                return (
                  <li key={application.id}>
                    <p>
                      {event.title} · {slot.title} ·{" "}
                      {formatFinancialTerms(
                        slot.financialTerms,
                      )}
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        respondToInvitation(
                          currentAccount,
                          application,
                          event,
                          slot,
                          "accept",
                        )
                      }
                    >
                      Accept invitation for {slot.title}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        respondToInvitation(
                          currentAccount,
                          application,
                          event,
                          slot,
                          "decline",
                        )
                      }
                    >
                      Decline invitation for {slot.title}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {currentAccount && (
        <section aria-label="Confirmed bookings">
          <h2>Confirmed bookings</h2>
          {visibleBookings.length === 0 ? (
            <p>No confirmed bookings yet.</p>
          ) : (
            <ul>
              {visibleBookings.map((booking) => (
                <li key={booking.id}>
                  <strong>{booking.eventTitle}</strong>
                  <span> · {booking.slotTitle}</span>
                  <p>{booking.bandName}</p>
                  <p>
                    {formatLondonEventTime(booking.startsAt)}
                  </p>
                  <p>
                    {formatFinancialTerms(
                      booking.financialTerms,
                    )}
                  </p>
                  <p>Confirmed</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {currentAccount && (
        <section aria-label="Reviews to submit">
          <h2>Reviews</h2>
          {reviewTargets.length === 0 ? (
            <p>No eligible reviews to submit.</p>
          ) : (
            reviewTargets.map((target) => (
              <form
                className="review-form"
                key={`${target.booking?.id ?? target.event.id}:${target.revieweeId}`}
                aria-label={`Review ${target.revieweeName}`}
                onSubmit={(submitEvent) => {
                  submitEvent.preventDefault();
                  const formData = new FormData(
                    submitEvent.currentTarget,
                  );
                  const ratings: ReviewRatings = {
                    reliability: Number(
                      formData.get("reliability"),
                    ),
                    communication: Number(
                      formData.get("communication"),
                    ),
                    professionalism: Number(
                      formData.get("professionalism"),
                    ),
                    paymentReliability: Number(
                      formData.get("paymentReliability"),
                    ),
                    organisation: Number(
                      formData.get("organisation"),
                    ),
                    fairness: Number(
                      formData.get("fairness"),
                    ),
                  };

                  submitReview(
                    currentAccount,
                    target,
                    ratings,
                    String(formData.get("feedback") ?? ""),
                  );
                }}
              >
                <h3>
                  Review {target.revieweeName} for{" "}
                  {target.event.title}
                </h3>
                {reviewFields.map(({ key, label }) => (
                  <label key={key}>
                    {label}
                    <select
                      name={key}
                      required
                      defaultValue=""
                      aria-label={label}
                    >
                      <option value="">
                        Choose a rating
                      </option>
                      {[1, 2, 3, 4, 5].map((rating) => (
                        <option
                          key={rating}
                          value={rating}
                        >
                          {rating}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
                <label>
                  Written feedback
                  <textarea
                    name="feedback"
                    required
                    maxLength={1000}
                  />
                </label>
                <button type="submit">
                  Submit review for {target.revieweeName}
                </button>
              </form>
            ))
          )}
        </section>
      )}
    </section>
  );
}

export { EventsPage };
