import { useEffect, useRef, useState } from "react";

import { createEventBookingStore } from "../../../backend/hasura/eventBookingStore";
import type { HasuraClient } from "../../../backend/hasura/hasuraClient";
import {
  formatFinancialTerms,
  formatLondonEventTime,
  londonDate,
} from "../../../shared.functions";
import type {
  LiveEvent,
  LocalAccount,
  Profile,
  VenueAvailability,
  VenueBookingRequest,
} from "../../../shared.types";

type Props = {
  client: HasuraClient;
  account: LocalAccount;
  events: LiveEvent[];
  eventsLoading?: boolean;
  profiles: Profile[];
  onEventsChanged: () => void;
};

type LoadState =
  | { status: "loading" }
  | { status: "error"; accountId: string; client: HasuraClient; message: string }
  | {
    status: "loaded";
    accountId: string;
    client: HasuraClient;
    requests: VenueBookingRequest[];
    availability?: VenueAvailability;
    venueAvailabilities: VenueAvailability[];
  };

function SharedVenueBookings({
  client,
  account,
  events,
  eventsLoading = false,
  profiles,
  onEventsChanged,
}: Props) {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [newDate, setNewDate] = useState("");
  const { id: accountId, accountType } = account;
  const availability = state.status === "loaded" ? state.availability : undefined;
  const identity = useRef({ accountId, accountType, client });
  const mounted = useRef(true);
  identity.current = { accountId, accountType, client };

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    setBusy(false);
    setError("");
    setNotice("");
    setNewDate("");
  }, [accountId, accountType, client]);

  useEffect(() => {
    if (accountType !== "venue" && accountType !== "promoter") {
      return;
    }

    let active = true;
    setState({ status: "loading" });
    const store = createEventBookingStore(client);
    const availability = accountType === "venue"
      ? store.getVenueAvailability(accountId)
      : Promise.resolve(undefined);
    const venueIds = accountType === "promoter"
      ? profiles.filter((profile) => profile.accountType === "venue")
        .map((profile) => profile.id)
      : [];
    const venueAvailabilities = venueIds.length === 0
      ? Promise.resolve([])
      : store.getVenueAvailabilities(venueIds);
    void Promise.all([
      store.getVenueRequests(),
      availability,
      venueAvailabilities,
    ])
      .then(([requests, result, advertised]) => {
        if (active) {
          setState({
            status: "loaded",
            accountId,
            client,
            requests: requests.filter((request) =>
              accountType === "venue"
                ? request.venueId === accountId
                : request.promoterId === accountId),
            availability: result,
            venueAvailabilities: advertised,
          });
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setState({
            status: "error",
            accountId,
            client,
            message: cause instanceof Error
              ? cause.message
              : "Could not load venue bookings.",
          });
        }
      });
    return () => { active = false; };
  }, [accountId, accountType, client, profiles, attempt]);

  async function change(
    operation: () => Promise<void>,
    message: string,
  ): Promise<void> {
    const isCurrent = () => mounted.current &&
      identity.current.accountId === accountId &&
      identity.current.accountType === accountType &&
      identity.current.client === client;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await operation();
      if (isCurrent()) {
        setNotice(message);
      }
    } catch (cause: unknown) {
      if (isCurrent()) {
        const reason = cause instanceof Error
          ? cause.message
          : "Venue booking could not be updated.";
        setError(
          `${reason} The change may have succeeded; check venue bookings before retrying.`,
        );
      }
    } finally {
      if (isCurrent()) {
        setState({ status: "loading" });
        setAttempt((previous) => previous + 1);
        onEventsChanged();
        setBusy(false);
      }
    }
  }

  if (accountType !== "venue" && accountType !== "promoter") {
    return null;
  }

  return (
    <section aria-label="Shared venue bookings">
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {state.status === "loading" && <p role="status">Loading venue bookings…</p>}
      {state.status === "error" && state.accountId === accountId &&
        state.client === client && (
          <>
            <p role="alert">{state.message}</p>
            <button type="button" onClick={() => setAttempt((previous) => previous + 1)}>
              Retry venue bookings
            </button>
          </>
        )}
      {state.status === "loaded" && state.accountId === accountId &&
        state.client === client && accountType === "promoter" && (
          <section aria-label="Book a venue">
            <h2>Book a venue</h2>
            <p>Only venues available on the event date can be requested.</p>
            {events.filter((event) => event.promoterId === accountId).map((event) => {
              const eventRequests = state.requests.filter((item) =>
                item.eventId === event.id);
              const activeRequest = eventRequests.find((item) =>
                (item.status === "pending" || item.status === "accepted"));
              const latestRequest = eventRequests[eventRequests.length - 1];
              const registeredVenues = profiles.filter((profile) =>
                profile.accountType === "venue");
              const availabilityByVenue = new Map(
                state.venueAvailabilities.map((item) => [item.venueId, item]),
              );
              const eventDate = londonDate(event.startsAt);
              const venues = registeredVenues.filter((profile) => {
                const venueAvailability = availabilityByVenue.get(profile.id);
                const advertisedDateAvailable =
                  !venueAvailability?.calendarEnabled ||
                  venueAvailability.availableDates.includes(eventDate);
                const alreadyBooked = events.some((bookedEvent) =>
                  bookedEvent.venueId === profile.id &&
                  londonDate(bookedEvent.startsAt) === eventDate);
                return advertisedDateAvailable && !alreadyBooked;
              });
              return (
                <article key={event.id}>
                  <h3>{event.title}</h3>
                  {activeRequest && (
                    <p>
                      Venue {activeRequest.status === "pending" ? "request pending" : "booking confirmed"}
                      {" with "}
                      {registeredVenues.find((profile) => profile.id === activeRequest.venueId)?.name ??
                        activeRequest.venueId}.
                    </p>
                  )}
                  {!activeRequest && latestRequest?.status === "rejected" && (
                    <p>Previous venue request rejected.</p>
                  )}
                  {!activeRequest && !event.venueId && event.status === "open" && (
                    registeredVenues.length === 0
                      ? <p>No registered venues available.</p>
                      : venues.length === 0
                        ? <p>No venues are available for this event date.</p>
                        : (
                      <form onSubmit={(submit) => {
                        submit.preventDefault();
                        const venueId = String(new FormData(submit.currentTarget).get("venueId"));
                        void change(
                          () => createEventBookingStore(client)
                            .requestVenue(crypto.randomUUID(), event.id, venueId),
                          `Venue request sent for ${event.title}.`,
                        );
                      }}>
                        <label htmlFor={`shared-venue-${event.id}`}>Venue for {event.title}</label>
                        <select id={`shared-venue-${event.id}`} name="venueId" required defaultValue="">
                          <option value="">Choose a venue</option>
                          {venues.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                        </select>
                        <button type="submit" disabled={busy}>Request venue for {event.title}</button>
                      </form>
                    )
                  )}
                </article>
              );
            })}
          </section>
        )}
      {state.status === "loaded" && state.accountId === accountId &&
        state.client === client && accountType === "venue" && availability && (
          <>
            <section aria-label="Venue availability">
              <h2>Venue availability</h2>
              <label>
                <input
                  type="checkbox"
                  checked={availability.calendarEnabled}
                  disabled={busy}
                  onChange={(changeEvent) => {
                    const checked = changeEvent.target.checked;
                    void change(
                      () => createEventBookingStore(client)
                        .saveVenueAvailability(accountId, checked, availability.availableDates),
                      "Venue availability updated.",
                    );
                  }}
                />
                Use an availability calendar
              </label>
              {availability.calendarEnabled ? (
                <form onSubmit={(submit) => {
                  submit.preventDefault();
                  if (availability.availableDates.includes(newDate)) {
                    setError("This date is already listed.");
                    return;
                  }
                  void change(
                    () => createEventBookingStore(client).saveVenueAvailability(
                      accountId, true, [...availability.availableDates, newDate],
                    ),
                    "Venue availability updated.",
                  );
                  setNewDate("");
                }}>
                  <label htmlFor="shared-available-date">Available date</label>
                  <input id="shared-available-date" type="date" required value={newDate}
                    onChange={(changeEvent) => setNewDate(changeEvent.target.value)} />
                  <button type="submit" disabled={busy}>Add available date</button>
                  <ul>
                    {availability.availableDates.map((date) => (
                      <li key={date}>
                        <time dateTime={date}>{date}</time>
                        <button type="button" disabled={busy}
                          aria-label={`Remove ${date} from availability`}
                          onClick={() => {
                            const dates = availability.availableDates.filter((item) => item !== date);
                            void change(
                              () => createEventBookingStore(client).saveVenueAvailability(accountId, true, dates),
                              "Venue availability updated.",
                            );
                          }}>
                          Remove
                        </button>
                      </li>
                    ))}
                  </ul>
                </form>
              ) : <p>Promoters may request any event date.</p>}
            </section>
            <section aria-label="Venue booking requests">
              <h2>Venue booking requests</h2>
              {state.requests.length === 0 ? <p>No venue booking requests yet.</p> :
                state.requests.map((request) => {
                  const event = events.find((item) => item.id === request.eventId &&
                    item.promoterId === request.promoterId);
                  return (
                    <article key={request.id}>
                      <h3>{request.eventTitle}</h3>
                      <p>Requested by {request.promoterName}
                        {event && ` · ${formatLondonEventTime(event.startsAt)}`}
                      </p>
                      {event ? (
                        <>
                          <p>{event.description}</p>
                          <p>{event.location} · {event.capacity} capacity · £{(event.ticketPricePence / 100).toFixed(2)} tickets</p>
                          <ul>{event.slots.map((slot) => (
                            <li key={slot.id}>{slot.title} · {slot.genre} · {slot.startTime} · {formatFinancialTerms(slot.financialTerms)}</li>
                          ))}</ul>
                        </>
                      ) : eventsLoading ? (
                        <p role="status">Loading event details…</p>
                      ) : <p role="alert">Event details unavailable. Refresh before accepting.</p>}
                      <p>{request.status === "pending" ? "Pending" : request.status === "accepted" ? "Accepted" :
                        request.status === "cancelled" ? "Cancelled" : "Rejected"}</p>
                      {request.status === "pending" && (
                        <>
                          <button type="button" disabled={busy || !event} onClick={() => {
                            void change(
                              () => createEventBookingStore(client).respondToVenue(request.id, "accept"),
                              "Venue booking confirmed.",
                            );
                          }}>Accept venue request for {request.eventTitle}</button>
                          <button type="button" disabled={busy} onClick={() => {
                            void change(
                              () => createEventBookingStore(client).respondToVenue(request.id, "reject"),
                              "Venue request rejected.",
                            );
                          }}>Reject venue request for {request.eventTitle}</button>
                        </>
                      )}
                    </article>
                  );
                })}
            </section>
          </>
        )}
    </section>
  );
}

export { SharedVenueBookings };
