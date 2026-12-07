import { createApplicationStore } from "../../../backend/components/applicationStore/applicationStore";
import { createEventStore } from "../../../backend/components/eventStore/eventStore";
import { createProfileStore } from "../../../backend/components/profileStore/profileStore";
import { createReviewStore } from "../../../backend/components/reviewStore/reviewStore";
import { createTicketOrderStore } from "../../../backend/components/ticketOrderStore/ticketOrderStore";
import { createVenueBookingStore } from "../../../backend/components/venueBookingStore/venueBookingStore";
import { filterAvailableEvents } from "../../../shared.functions";
import { sampleProfiles } from "../../../shared.data";
import type {
  LocalAccount,
  LiveEvent,
  Profile,
} from "../../../shared.types";
import { Link } from "react-router-dom";

const storage = window.localStorage;
const applicationStore = createApplicationStore(storage);
const eventStore = createEventStore(storage);
const profileStore = createProfileStore(storage);
const reviewStore = createReviewStore(storage);
const ticketOrderStore = createTicketOrderStore(storage);
const venueBookingStore = createVenueBookingStore(storage);

type DashboardProps = {
  currentAccount?: LocalAccount;
  profiles?: Profile[];
};

type Metric = {
  label: string;
  value: string | number;
};

function getProfiles(profiles: Profile[]): Profile[] {
  const profilesById = new Map(
    [...sampleProfiles, ...profileStore.getAll(), ...profiles]
      .map((profile) => [profile.id, profile]),
  );
  return [...profilesById.values()];
}

function getEventName(
  eventId: string,
  events: LiveEvent[],
): string {
  return events.find((event) => event.id === eventId)?.title ??
    "Event no longer available";
}

function MetricCard({ label, value }: Metric) {
  return (
    <article
      className="dashboard-metric"
      aria-label={`${label}: ${value}`}
    >
      <p>{label}</p>
      <strong>{value}</strong>
    </article>
  );
}

function MetricGrid({ metrics }: { metrics: Metric[] }) {
  return (
    <section
      className="dashboard-metrics"
      aria-label="At a glance"
    >
      {metrics.map((metric) => (
        <MetricCard key={metric.label} {...metric} />
      ))}
    </section>
  );
}

function Dashboard({
  currentAccount,
  profiles = [],
}: DashboardProps) {
  if (!currentAccount) {
    return (
      <section className="dashboard-page dashboard-signed-out">
        <p className="dashboard-kicker"></p>
        <h1>Your backstage starts here</h1>
        <p>
          Sign in
        </p>
        <Link className="dashboard-link" to="/login">
          Sign in
        </Link>
      </section>
    );
  }

  const events = eventStore.getAll();
  const applications = applicationStore.getAll();
  const accountProfiles = getProfiles(profiles);
  const reputation = reviewStore.getReputationFor(
    currentAccount.id,
  );
  const roleTitle =
    `${currentAccount.accountType[0].toUpperCase()}` +
    `${currentAccount.accountType.slice(1)}`;

  const reputationValue = reputation.reviewCount > 0
    ? reputation.average.toFixed(1)
    : "New";

  const reputationPanel = (
    <section
      className="dashboard-panel dashboard-reputation"
      aria-label="Reputation"
    >
      <p className="dashboard-kicker">The word on you</p>
      <h2>Your reputation</h2>
      <strong>{reputationValue}</strong>
      <p>
        {reputation.reviewCount === 1
          ? "1 review"
          : `${reputation.reviewCount} reviews`}
      </p>
      <Link to={`/profiles/${currentAccount.id}`}>
        See your profile
      </Link>
    </section>
  );

  let metrics: Metric[];
  let activity: React.ReactNode;

  if (currentAccount.accountType === "band") {
    const acceptedApplications = applications.filter(
      (application) => application.status === "accepted",
    );
    const bookedSlots = new Set(
      acceptedApplications.map(
        (application) =>
          `${application.eventId}:${application.slotId}`,
      ),
    );
    const eventListings = events.map((event) => ({
      ...event,
      slots: event.slots.map((slot) =>
        bookedSlots.has(`${event.id}:${slot.id}`)
          ? { ...slot, status: "filled" as const }
          : slot,
      ),
    }));
    const availableGigs = filterAvailableEvents(
      eventListings,
      {},
    );
    const bandApplications = applicationStore.getByBandId(
      currentAccount.id,
    );
    const bookings = acceptedApplications.flatMap(
      (application) =>
        application.booking?.bandId === currentAccount.id
          ? [application.booking]
          : [],
    );
    const upcoming = bookings.filter(
      (booking) =>
        Date.parse(booking.startsAt) > Date.now() &&
        events.some((event) => event.id === booking.eventId && event.status === "open"),
    );
    const past = bookings.filter((booking) =>
      events.some(
        (event) =>
          event.id === booking.eventId &&
          event.status === "completed" &&
          Date.parse(event.startsAt) <= Date.now(),
      ),
    );

    metrics = [
      { label: "Available gigs", value: availableGigs.length },
      { label: "Applications", value: bandApplications.length },
      { label: "Upcoming bookings", value: upcoming.length },
      { label: "Past performances", value: past.length },
    ];
    activity = (
      <>
        <section
          className="dashboard-panel"
          aria-label="Upcoming bookings"
        >
          <p className="dashboard-kicker">On the bill next</p>
          <h2>Upcoming bookings</h2>
          {upcoming.length === 0 ? (
            <p>No upcoming bookings yet. Your next show is out there.</p>
          ) : (
            <ul className="dashboard-list">
              {upcoming.map((booking) => (
                <li key={booking.id}>
                  <strong>{booking.eventTitle}</strong>
                  <span>{booking.slotTitle}</span>
                  <time dateTime={booking.startsAt}>
                    {new Date(booking.startsAt)
                      .toLocaleDateString("en-GB", {
                        timeZone: "Europe/London",
                      })}
                  </time>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section
          className="dashboard-panel"
          aria-label="Your applications"
        >
          <p className="dashboard-kicker">Out in the world</p>
          <h2>Your applications</h2>
          {bandApplications.length === 0 ? (
            <p>No applications yet. Find a gig and make some noise.</p>
          ) : (
            <ul className="dashboard-list">
              {bandApplications.map((application) => (
                <li key={application.id}>
                  <strong>
                    {getEventName(application.eventId, events)}
                  </strong>
                  <span>
                    {application.status === "accepted"
                      ? "Booking confirmed"
                      : application.status === "invited"
                        ? "Invitation received"
                        : application.status === "declined"
                          ? "Application declined"
                          : "Waiting to hear"}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <Link className="dashboard-link" to="/events">
            Find a gig
          </Link>
        </section>
        <section
          className="dashboard-panel"
          aria-label="Past performances"
        >
          <p className="dashboard-kicker">Played and done</p>
          <h2>Past performances</h2>
          {past.length === 0 ? (
            <p>Your set history will show up here.</p>
          ) : (
            <ul className="dashboard-list">
              {past.map((booking) => (
                <li key={booking.id}>
                  <strong>{booking.eventTitle}</strong>
                  <span>{booking.slotTitle}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        {reputationPanel}
      </>
    );
  } else if (currentAccount.accountType === "promoter") {
    const promoterEvents = events.filter(
      (event) => event.promoterId === currentAccount.id,
    );
    const promoterApplications = applicationStore.getByEventIds(
      promoterEvents.map((event) => event.id),
    );
    const promoterVenueRequests =
      venueBookingStore.getRequestsForPromoter(currentAccount.id);
    const bandProfiles = accountProfiles.filter(
      (profile) => profile.accountType === "band",
    );
    const venueProfiles = [...new Map(
      [...profileStore.getAll(), ...profiles]
        .map((profile) => [profile.id, profile]),
    ).values()].filter(
      (profile) => profile.accountType === "venue",
    );

    metrics = [
      { label: "Your events", value: promoterEvents.length },
      {
        label: "Band applications",
        value: promoterApplications.length,
      },
      {
        label: "Venue requests",
        value: promoterVenueRequests.length,
      },
      { label: "Band profiles", value: bandProfiles.length },
      { label: "Registered venues", value: venueProfiles.length },
    ];
    activity = (
      <>
        <section
          className="dashboard-panel"
          aria-label="Your events"
        >
          <p className="dashboard-kicker">Your nights</p>
          <h2>Your events</h2>
          {promoterEvents.length === 0 ? (
            <p>No events on the calendar yet. Start planning a night.</p>
          ) : (
            <ul className="dashboard-list">
              {promoterEvents.map((event) => {
                const eventApplications =
                  promoterApplications.filter(
                    (application) =>
                      application.eventId === event.id,
                  );
                const venueRequest =
                  venueBookingStore.getForEvent(event.id)
                    .find((request) =>
                      request.status === "pending" ||
                      request.status === "accepted",
                    );
                const reserved = ticketOrderStore.getReservedQuantity(event.id);

                return (
                  <li key={event.id}>
                    <strong>{event.title}</strong>
                    <span>
                      {eventApplications.length} band{" "}
                      {eventApplications.length === 1
                        ? "application"
                        : "applications"}
                    </span>
                    <span>
                      {venueRequest?.status === "accepted"
                        ? "Venue confirmed"
                        : venueRequest?.status === "pending"
                          ? "Venue request pending"
                          : event.venueId
                            ? "Venue listed; booking not confirmed"
                            : "No venue request"}
                    </span>
                    <span>{reserved} {reserved === 1 ? "ticket" : "tickets"} reserved · no payments collected</span>
                  </li>
                );
              })}
            </ul>
          )}
          <Link className="dashboard-link" to="/events">
            Manage events
          </Link>
        </section>
        <section
          className="dashboard-panel"
          aria-label="Find collaborators"
        >
          <p className="dashboard-kicker">Your next lineup</p>
          <h2>Find collaborators</h2>
          <p>
            {bandProfiles.length} band profiles and{" "}
            {venueProfiles.length} registered venues to explore.
          </p>
          <Link className="dashboard-link" to="/events">
            Browse events and bookings
          </Link>
        </section>
        {reputationPanel}
      </>
    );
  } else {
    const venueRequests =
      venueBookingStore.getRequestsForVenue(currentAccount.id);
    const pendingRequests = venueRequests.filter(
      (request) => request.status === "pending",
    );
    const acceptedEvents = venueRequests.flatMap((request) => {
      if (request.status !== "accepted") {
        return [];
      }

      const event = events.find(
        (item) =>
          item.id === request.eventId &&
          item.venueId === currentAccount.id,
      );
      return event ? [event] : [];
    });
    const upcoming = acceptedEvents.filter(
      (event) =>
        event.status === "open" &&
        Date.parse(event.startsAt) > Date.now(),
    );
    const past = acceptedEvents.filter(
      (event) =>
        event.status === "completed" &&
        Date.parse(event.startsAt) <= Date.now(),
    );
    const promoterProfiles = accountProfiles.filter(
      (profile) => profile.accountType === "promoter",
    );

    metrics = [
      { label: "Pending requests", value: pendingRequests.length },
      { label: "Upcoming events", value: upcoming.length },
      { label: "Event history", value: past.length },
      {
        label: "Promoter profiles",
        value: promoterProfiles.length,
      },
    ];
    activity = (
      <>
        <section
          className="dashboard-panel"
          aria-label="Booking requests"
        >
          <p className="dashboard-kicker">In your inbox</p>
          <h2>Booking requests</h2>
          {pendingRequests.length === 0 ? (
            <p>No new booking requests. Your calendar is clear.</p>
          ) : (
            <ul className="dashboard-list">
              {pendingRequests.map((request) => (
                <li key={request.id}>
                  <strong>{request.eventTitle}</strong>
                  <span>From {request.promoterName}</span>
                  <time dateTime={request.requestedAt}>
                    {new Date(request.requestedAt)
                      .toLocaleDateString("en-GB")}
                  </time>
                </li>
              ))}
            </ul>
          )}
          <Link className="dashboard-link" to="/events">
            Manage venue requests
          </Link>
        </section>
        <section
          className="dashboard-panel"
          aria-label="Upcoming venue events"
        >
          <p className="dashboard-kicker">Coming through</p>
          <h2>Upcoming events</h2>
          {upcoming.length === 0 ? (
            <p>No events booked at your venue yet.</p>
          ) : (
            <ul className="dashboard-list">
              {upcoming.map((event) => (
                <li key={event.id}>
                  <strong>{event.title}</strong>
                  <span>{event.location}</span>
                  <time dateTime={event.startsAt}>
                    {new Date(event.startsAt)
                      .toLocaleDateString("en-GB", {
                        timeZone: "Europe/London",
                      })}
                  </time>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section
          className="dashboard-panel"
          aria-label="Venue event history"
        >
          <p className="dashboard-kicker">The archive</p>
          <h2>Event history</h2>
          {past.length === 0 ? (
            <p>Your completed nights will live here.</p>
          ) : (
            <ul className="dashboard-list">
              {past.map((event) => (
                <li key={event.id}>
                  <strong>{event.title}</strong>
                  <span>Completed</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        {reputationPanel}
      </>
    );
  }

  return (
    <section
      className={`dashboard-page dashboard-${currentAccount.accountType}`}
      aria-label={`${roleTitle} dashboard`}
    >
      <header className="dashboard-hero">
        <div>
          <p className="dashboard-kicker"></p>
          <h2>{roleTitle} dashboard</h2>
          <h1>{currentAccount.username}</h1>
          <Link className="dashboard-hero-link" to="/events">
            Open events <span aria-hidden="true">↗</span>
          </Link>
        </div>
        <span className="dashboard-hero-stamp" aria-hidden="true">
          {currentAccount.accountType === "band"
            ? "PLAY"
            : currentAccount.accountType === "promoter"
              ? "MAKE"
              : "HOST"}
        </span>
      </header>

      <MetricGrid metrics={metrics} />

      <div className="dashboard-content">
        {activity}
      </div>
    </section>
  );
}

export { Dashboard };
