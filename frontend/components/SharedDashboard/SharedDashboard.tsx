import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { createEventBookingStore } from "../../../backend/hasura/eventBookingStore";
import { createSharedTicketStore } from "../../../backend/hasura/ticketStore";
import type { TicketInventory } from "../../../backend/hasura/ticketStore";
import type { HasuraClient } from "../../../backend/hasura/hasuraClient";
import { filterAvailableEvents, formatLondonEventTime } from "../../../shared.functions";
import type {
  ConfirmedBooking,
  GigApplication,
  LiveEvent,
  LocalAccount,
  Profile,
  VenueBookingRequest,
} from "../../../shared.types";
import { SharedReputation } from "../SharedReputation/SharedReputation";
import { SharedVenueAvailability } from "../SharedVenueAvailability/SharedVenueAvailability";

type Props = {
  client: HasuraClient; account: LocalAccount; reviewsEnabled?: boolean; ticketsEnabled?: boolean;
  profiles?: Profile[]; profilesLoading?: boolean; profilesError?: string;
};

type State =
  | { status: "loading" }
  | { status: "error"; message: string; accountId: string; client: HasuraClient }
  | {
    status: "loaded";
    accountId: string;
    client: HasuraClient;
    events: LiveEvent[];
    applications: GigApplication[];
    bookings: ConfirmedBooking[];
    venueRequests: VenueBookingRequest[];
  };

type TicketSummaryState =
  | { status: "loading" }
  | { status: "error"; client: HasuraClient; eventId: string; message: string }
  | { status: "loaded"; client: HasuraClient; eventId: string; inventory: TicketInventory[] };

function TicketSalesSummary({ client, eventId }: { client: HasuraClient; eventId: string }) {
  const [state, setState] = useState<TicketSummaryState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setState({ status: "loading" });
    void createSharedTicketStore(client).getInventory(eventId).then((inventory) => {
      if (active) setState({ status: "loaded", client, eventId, inventory });
    }).catch((cause: unknown) => {
      if (active) setState({ client, eventId,
        status: "error",
        message: cause instanceof Error ? cause.message : "Could not load ticket totals." });
    });
    return () => { active = false; };
  }, [client, eventId, attempt]);
  if (state.status === "loading" || state.client !== client || state.eventId !== eventId) {
    return <p role="status">Loading ticket totals…</p>;
  }
  if (state.status === "error") return <><p role="alert">{state.message}</p>
    <button type="button" onClick={() => setAttempt((previous) => previous + 1)}>Retry ticket totals</button></>;
  const count = state.inventory.reduce((total, ticket) =>
    total + ticket.reservedQuantity, 0);
  return <>
    <p>{count} {count === 1 ? "ticket" : "tickets"} reserved · no payments collected</p>
    {state.inventory.length === 0 && <p>No ticket types yet.</p>}
    {state.inventory.length > 0 && <ul aria-label="Ticket types and availability">
      {state.inventory.map((ticket) => <li key={ticket.id}>
        {ticket.name} · {ticket.reservedQuantity} reserved · {ticket.remaining} remaining of {ticket.quantity}
        {" · £"}{(ticket.pricePence / 100).toFixed(2)}
      </li>)}
    </ul>}
  </>;
}

function SharedDashboard({ client, account, reviewsEnabled = false, ticketsEnabled = false,
  profiles = [], profilesLoading = false, profilesError = "" }: Props) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const { id: accountId, accountType } = account;

  useEffect(() => {
    let active = true;
    setState({ status: "loading" });
    const store = createEventBookingStore(client);
    void Promise.all([
      store.getEvents(),
      accountType === "venue" ? Promise.resolve([]) : store.getApplications(),
      accountType === "band" ? store.getConfirmedBookings() : Promise.resolve([]),
      accountType === "band" ? Promise.resolve([]) : store.getVenueRequests(),
    ]).then(([events, applications, bookings, venueRequests]) => {
      if (active) {
        setState({ status: "loaded", accountId, client, events, applications, bookings, venueRequests });
      }
    }).catch((cause: unknown) => {
      if (active) {
        setState({
          status: "error", accountId, client,
          message: cause instanceof Error ? cause.message : "Could not load your dashboard.",
        });
      }
    });
    return () => { active = false; };
  }, [accountId, accountType, client, attempt]);

  if (state.status === "loading" || state.accountId !== accountId || state.client !== client) {
    return <p role="status">Loading shared dashboard…</p>;
  }
  if (state.status === "error") {
    return (
      <section>
        <h1>Dashboard</h1>
        <p role="alert">{state.message}</p>
        <button type="button" onClick={() => setAttempt((previous) => previous + 1)}>
          Retry dashboard
        </button>
      </section>
    );
  }

  const ownedEvents = state.events.filter((event) => event.promoterId === accountId);
  const availableGigs = filterAvailableEvents(state.events, {});
  const ownApplications = state.applications.filter((application) =>
    accountType === "band"
      ? application.bandId === accountId
      : ownedEvents.some((event) => event.id === application.eventId));
  const invitations = ownApplications.filter((application) => application.status === "invited");
  const ownBookings = state.bookings.filter((booking) => booking.bandId === accountId);
  const ownRequests = state.venueRequests.filter((request) =>
    accountType === "venue" ? request.venueId === accountId : request.promoterId === accountId);
  const upcomingBookings = ownBookings.filter((booking) =>
    Date.parse(booking.startsAt) > Date.now() &&
    state.events.some((event) => event.id === booking.eventId && event.status === "open"));
  const pastBookings = ownBookings.filter((booking) =>
    state.events.some((event) => event.id === booking.eventId && event.status === "completed" &&
      Date.parse(event.startsAt) <= Date.now()));
  const missingBookings = ownBookings.filter((booking) =>
    !state.events.some((event) => event.id === booking.eventId));
  const venueEvents = state.events.filter((event) =>
    event.venueId === accountId && ownRequests.some((request) =>
      request.eventId === event.id && request.status === "accepted"));
  const upcomingVenueEvents = venueEvents.filter((event) =>
    event.status === "open" && Date.parse(event.startsAt) > Date.now());
  const pastVenueEvents = venueEvents.filter((event) =>
    event.status === "completed" && Date.parse(event.startsAt) <= Date.now());
  function profileList(type: "band" | "venue" | "promoter", label: string) {
    const matches = profiles.filter((profile) => profile.accountType === type && profile.id !== accountId);
    return <section aria-label={`Find ${label}`}>
      <h2>Find {label}</h2>
      {profilesLoading ? <p role="status">Loading profiles…</p> : profilesError
        ? <p>Profile discovery is unavailable.</p> : matches.length === 0
          ? <p>No {label} found.</p> : <>
            <p>Profiles are listed for discovery; availability is not guaranteed.</p>
            <ul>{matches.map((profile) => <li key={profile.id}>
              <Link to={`/profiles/${profile.id}`}>{profile.name}</Link>
            </li>)}</ul>
          </>}
    </section>;
  }

  return (
    <section className={`dashboard-page dashboard-${accountType}`} aria-label={`${accountType} shared dashboard`}>
      <h1>{account.username}'s dashboard</h1>
      <button type="button" onClick={() => setAttempt((previous) => previous + 1)}>
        Refresh dashboard
      </button>
      <p>Experimental shared dashboard. Backend permissions and data are not yet verified.</p>
      {profilesError && <p role="alert">{profilesError}</p>}
      <Link to="/events">Open events</Link>
      {accountType === "band" && (
        <>
          <section aria-label="Available gigs">
            <h2>Available gigs</h2>
            <p>{availableGigs.length} available gigs</p>
            {availableGigs.length === 0 ? <p>No available gigs right now.</p> : (
              <ul>{availableGigs.map((event) => (
                <li key={event.id}>
                  <strong>{event.title}</strong>
                  <p>{event.location} · {formatLondonEventTime(event.startsAt)}</p>
                  <p>{event.slots.filter((slot) => slot.status === "available")
                    .map((slot) => `${slot.title} · ${slot.genre}`).join(", ")}</p>
                </li>
              ))}</ul>
            )}
          </section>
          <section aria-label="Your applications">
            <h2>Your applications</h2>
            {ownApplications.length === 0 ? <p>No applications yet.</p> : (
              <ul>{ownApplications.map((application) => (
                <li key={application.id}>
                  <strong>{state.events.find((event) => event.id === application.eventId)?.title ??
                    "Event details unavailable"}</strong>
                  <p>Application {application.status}</p>
                </li>
              ))}</ul>
            )}
          </section>
          <section aria-label="Invitations">
            <h2>Invitations</h2>
            {invitations.length === 0
              ? <p>No invitations yet.</p> : (
                <ul>{invitations.map((invitation) => (
                  <li key={invitation.id}>
                    <strong>{state.events.find((event) => event.id === invitation.eventId)?.title ??
                      "Event details unavailable"}</strong>
                    <p>{state.events.find((event) => event.id === invitation.eventId)?.slots
                      .find((slot) => slot.id === invitation.slotId)?.title ?? "Performance slot unavailable"}</p>
                    <p>Invitation received</p>
                  </li>
                ))}</ul>
              )}
          </section>
          <section aria-label="Upcoming bookings">
            <h2>Upcoming bookings</h2>
            {upcomingBookings.length === 0 ? <p>No upcoming bookings yet.</p> : (
              <ul>{upcomingBookings.map((booking) => (
                <li key={booking.id}>
                  {booking.eventTitle} · {booking.slotTitle} · {formatLondonEventTime(booking.startsAt)}
                </li>
              ))}</ul>
            )}
          </section>
          <section aria-label="Past performances">
            <h2>Past performances</h2>
            {pastBookings.length === 0 ? <p>No completed performances yet.</p> : (
              <ul>{pastBookings.map((booking) => (
                <li key={booking.id}>{booking.eventTitle} · {booking.slotTitle}</li>
              ))}</ul>
            )}
          </section>
          {missingBookings.map((booking) => (
            <p role="alert" key={booking.id}>
              {booking.eventTitle} · Event details unavailable; booking status cannot be shown.
            </p>
          ))}
        </>
      )}
      {accountType === "promoter" && (
        <>
        <section aria-label="Your events">
          <h2>Your events</h2>
          {ownedEvents.length === 0 ? <p>No shared events yet.</p> : (
            <ul>{ownedEvents.map((event) => {
              const eventApplications = ownApplications.filter((application) => application.eventId === event.id);
              const count = eventApplications.length;
              const venue = ownRequests.find((request) => request.eventId === event.id &&
                (request.status === "pending" || request.status === "accepted"));
              return (
                <li key={event.id}>
                  <strong>{event.title}</strong>
                  <p>{event.status} · {formatLondonEventTime(event.startsAt)}</p>
                  <p>{count} band {count === 1 ? "application" : "applications"}</p>
                  <p>{venue?.status === "pending" ? "Venue request pending" :
                    venue?.status === "accepted" ? "Venue confirmed" : "No active venue request"}</p>
                  {event.slots.length > 0 && <ul aria-label={`${event.title} performance slots`}>
                    {event.slots.map((slot) => <li key={slot.id}>
                      {slot.title} · {slot.genre} · {slot.status}
                    </li>)}
                  </ul>}
                  {eventApplications.length > 0 && (
                    <ul aria-label={`${event.title} band applications`}>
                      {eventApplications.map((application) => (
                        <li key={application.id}>
                          {application.bandName} · {event.slots.find((slot) => slot.id === application.slotId)?.title ??
                            "Performance slot unavailable"} · {application.status === "accepted"
                              ? "Booking confirmed"
                              : application.status === "invited"
                                ? "Invitation sent"
                                : application.status === "declined"
                                  ? "Application declined"
                                  : application.status === "cancelled"
                                    ? "Application cancelled" : "Application pending"}
                        </li>
                      ))}
                    </ul>
                  )}
                  {ticketsEnabled && <TicketSalesSummary key={`${event.id}-${attempt}`} client={client} eventId={event.id} />}
                </li>
              );
            })}</ul>
          )}
          {!ticketsEnabled && <p>Ticket sales are not yet available in the shared dashboard.</p>}
        </section>
        {profileList("band", "bands")}
        {profileList("venue", "venues")}
        </>
      )}
      {accountType === "venue" && (
        <>
        <section aria-label="Booking requests">
          <h2>Booking requests</h2>
          {ownRequests.length === 0 ? <p>No venue booking requests yet.</p> : (
            <ul>{ownRequests.map((request) => (
              <li key={request.id}>
                <strong>{request.eventTitle}</strong>
                <p>From {request.promoterName}</p>
                <p>{request.status === "pending" ? "Pending" : request.status === "accepted" ? "Accepted" :
                  request.status === "cancelled" ? "Cancelled" : "Rejected"}</p>
              </li>
            ))}</ul>
          )}
        </section>
        <SharedVenueAvailability key={`${accountId}-${attempt}`} client={client} venueId={accountId} />
        <section aria-label="Upcoming venue events">
          <h2>Upcoming events</h2>
          {upcomingVenueEvents.length === 0 ? <p>No upcoming events yet.</p> : (
            <ul>{upcomingVenueEvents.map((event) => (
              <li key={event.id}>{event.title} · {formatLondonEventTime(event.startsAt)}</li>
            ))}</ul>
          )}
        </section>
        <section aria-label="Venue event history">
          <h2>Event history</h2>
          {pastVenueEvents.length === 0 ? <p>No completed events yet.</p> : (
            <ul>{pastVenueEvents.map((event) => <li key={event.id}>{event.title}</li>)}</ul>
          )}
        </section>
        {profileList("promoter", "promoters")}
        </>
      )}
      {reviewsEnabled
        ? <SharedReputation key={`${accountId}-${attempt}`} client={client} profileId={accountId} profiles={profiles} />
        : <p>Reputation is not yet available in the shared dashboard.</p>}
    </section>
  );
}

export { SharedDashboard };
