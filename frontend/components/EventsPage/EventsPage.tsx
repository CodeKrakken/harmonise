import { useState } from "react";

import { createEventStore } from "../../../backend/components/eventStore/eventStore";
import { sampleProfiles } from "../../../shared.data";
import type {
  FinancialTerms,
  LocalAccount,
  LiveEvent,
} from "../../../shared.types";
import { EventForm } from "../EventForm/EventForm";

const eventStore = createEventStore(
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

  const venues = sampleProfiles.filter(
    (profile) => profile.accountType === "venue",
  );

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

  return (
    <section className="events-page">
      <p className="eyebrow">Gigs and opportunities</p>
      <h1>Events</h1>
      <p className="lead">
        Find a stage or put a night together.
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

      <section aria-label="Event listings">
        <h2>All events</h2>
        {events.length === 0 ? (
          <p>No events published yet.</p>
        ) : (
          <div className="event-list">
            {events.map((event) => {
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
                      : "No venue booked through Backline"}
                  </p>
                  <p>
                    £{(event.ticketPricePence / 100)
                      .toFixed(2)} tickets · {event.capacity} capacity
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
                </article>
              );
            })}
          </div>
        )}
      </section>
    </section>
  );
}

export { EventsPage };
