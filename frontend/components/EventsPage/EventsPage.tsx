import { useState } from "react";

import { createApplicationStore } from "../../../backend/components/applicationStore/applicationStore";
import { createEventStore } from "../../../backend/components/eventStore/eventStore";
import { filterAvailableEvents } from "../../../shared.functions";
import { sampleProfiles } from "../../../shared.data";
import type {
  EventFilters,
  FinancialTerms,
  LocalAccount,
  LiveEvent,
} from "../../../shared.types";
import { EventForm } from "../EventForm/EventForm";

const eventStore = createEventStore(
  window.localStorage,
);
const applicationStore = createApplicationStore(
  window.localStorage,
);

function formatFinancialTerms(
  terms: FinancialTerms,
): string {
  if (terms.type === "fixed_fee") {
    return `Fixed fee £${(terms.amountPence / 100).toFixed(2)}`;
  }

  if (terms.type === "percentage_ticket_revenue") {
    return `${terms.percentage}% of ticket revenue`;
  }

  if (terms.type === "door_split") {
    return `${terms.bandPercentage}% door split`;
  }

  if (
    terms.type === "guaranteed_minimum_plus_percentage"
  ) {
    return (
      `£${(terms.minimumPence / 100).toFixed(2)} ` +
      `guarantee + ${terms.percentage}%`
    );
  }

  return "No guarantee";
}

type EventsPageProps = {
  currentAccount?: LocalAccount;
};

function EventsPage({
  currentAccount,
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
  const availableEvents = filterAvailableEvents(
    events,
    filters,
  );

  const venues = sampleProfiles.filter(
    (profile) => profile.accountType === "venue",
  );
  const promoterEvents =
    currentAccount?.accountType === "promoter"
      ? events.filter(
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

      {creating &&
        currentAccount?.accountType === "promoter" && (
        <section aria-label="Create event">
          <h2>Publish an event</h2>
          <EventForm
            promoter={currentAccount}
            venues={venues}
            onSubmit={(details) =>
              publishEvent(currentAccount.id, details)
            }
          />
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
                    {new Date(event.startsAt)
                      .toLocaleString("en-GB")}
                  </p>
                  <p>{event.location}</p>
                  <p>
                    {venue
                      ? venue.name
                      : "No venue booked through Harmonise"}
                  </p>
                  <p>
                    £{(event.ticketPricePence / 100)
                      .toFixed(2)} tickets · {event.capacity} capacity
                  </p>
                  <ul>
                    {event.slots.map((slot) => (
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
                          (applications.some(
                            (application) =>
                              application.eventId === event.id &&
                              application.slotId === slot.id &&
                              application.bandId ===
                                currentAccount.id,
                          ) ? (
                            <span>Application pending</span>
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
                    ))}
                  </ul>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {currentAccount?.accountType === "promoter" && (
        <section aria-label="Applications to your events">
          <h2>Applications to your events</h2>
          {promoterApplications.length === 0 ? (
            <p>No applications received yet.</p>
          ) : (
            <ul>
              {promoterApplications.map((application) => {
                const event = promoterEvents.find(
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
                      This application refers to an
                      unavailable event or performance
                      slot.
                    </li>
                  );
                }

                return (
                  <li key={application.id}>
                    <strong>{application.bandName}</strong>
                    <span>
                      {" "}applied for {slot.title} at{" "}
                      {event.title}
                    </span>
                    <p>Pending</p>
                    {application.message && (
                      <p>{application.message}</p>
                    )}
                    <time dateTime={application.createdAt}>
                      {new Date(application.createdAt)
                        .toLocaleDateString("en-GB")}
                    </time>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </section>
  );
}

export { EventsPage };
