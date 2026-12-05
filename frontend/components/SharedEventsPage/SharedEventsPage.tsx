import { useEffect, useState } from "react";

import { createEventBookingStore } from "../../../backend/hasura/eventBookingStore";
import type { HasuraClient } from "../../../backend/hasura/hasuraClient";
import {
  filterAvailableEvents,
  formatFinancialTerms,
  formatLondonEventTime,
} from "../../../shared.functions";
import type {
  EventFilters,
  LiveEvent,
  Profile,
} from "../../../shared.types";

type SharedEventsPageProps = {
  client: HasuraClient;
  profiles?: Profile[];
};

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "loaded"; events: LiveEvent[] };

function SharedEventsPage({
  client,
  profiles = [],
}: SharedEventsPageProps) {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [filters, setFilters] = useState<EventFilters>({});

  useEffect(() => {
    let active = true;
    setState({ status: "loading" });
    void createEventBookingStore(client).getEvents()
      .then((events) => {
        if (active) {
          setState({ status: "loaded", events });
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setState({
            status: "error",
            message: cause instanceof Error
              ? cause.message
              : "Could not load shared gigs.",
          });
        }
      });

    return () => {
      active = false;
    };
  }, [client, attempt]);

  return (
    <section className="events-page">
      <p className="eyebrow">Gigs and opportunities</p>
      <h1>Events</h1>
      <p>
        Read-only preview: applications, bookings, reviews and
        ticket reservations are not available here yet.
      </p>
      {state.status === "loading" && (
        <p role="status">Loading shared gigs…</p>
      )}
      {state.status === "error" && (
        <>
          <p role="alert">{state.message}</p>
          <button type="button" onClick={() => setAttempt(attempt + 1)}>
            Retry
          </button>
        </>
      )}
      {state.status === "loaded" && (
        <>
          <section aria-label="Gig filters">
            <h2>Find a gig</h2>
            <label htmlFor="shared-filter-location">Filter by location</label>
            <input
              id="shared-filter-location"
              value={filters.location ?? ""}
              onChange={(change) => setFilters({
                ...filters,
                location: change.target.value,
              })}
            />
            <label htmlFor="shared-filter-genre">Filter by genre</label>
            <input
              id="shared-filter-genre"
              value={filters.genre ?? ""}
              onChange={(change) => setFilters({
                ...filters,
                genre: change.target.value,
              })}
            />
            <label htmlFor="shared-filter-date">Filter by date</label>
            <input
              id="shared-filter-date"
              type="date"
              value={filters.date ?? ""}
              onChange={(change) => setFilters({
                ...filters,
                date: change.target.value,
              })}
            />
          </section>
          <section aria-label="Event listings">
            <h2>Available gigs</h2>
            {filterAvailableEvents(state.events, filters).length === 0 ? (
              <p>
                {state.events.length === 0
                  ? "No events published yet."
                  : "No available gigs match your filters."}
              </p>
            ) : (
              <div className="event-list">
                {filterAvailableEvents(state.events, filters).map((event) => {
                  const venue = profiles.find(
                    (profile) =>
                      profile.id === event.venueId &&
                      profile.accountType === "venue",
                  );
                  return (
                    <article className="event-card" key={event.id}>
                      <p className="eyebrow">{event.status}</p>
                      <h3>{event.title}</h3>
                      <p>{event.description}</p>
                      <p>{formatLondonEventTime(event.startsAt)}</p>
                      <p>{event.location}</p>
                      <p>
                        {event.venueId
                          ? venue?.name ?? "Venue profile unavailable"
                          : "No venue booked through Harmonise"}
                      </p>
                      <p>
                        £{(event.ticketPricePence / 100).toFixed(2)} tickets
                        {" · "}{event.capacity} capacity
                      </p>
                      <ul>
                        {event.slots.map((slot) => (
                          <li key={slot.id}>
                            {slot.title} · {slot.genre} · {slot.startTime} ·{" "}
                            {formatFinancialTerms(slot.financialTerms)}
                          </li>
                        ))}
                      </ul>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}
    </section>
  );
}

export { SharedEventsPage };
