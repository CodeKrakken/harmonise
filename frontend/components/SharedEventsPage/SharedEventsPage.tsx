import { useEffect, useState } from "react";

import { createEventBookingStore } from "../../../backend/hasura/eventBookingStore";
import type { HasuraClient } from "../../../backend/hasura/hasuraClient";
import {
  formatFinancialTerms,
  formatLondonEventTime,
  londonDate,
  validateEvent,
} from "../../../shared.functions";
import type {
  EventFilters,
  FinancialTerms,
  GigApplication,
  LiveEvent,
  LocalAccount,
  Profile,
} from "../../../shared.types";
import { EventForm } from "../EventForm/EventForm";
import { SharedVenueBookings } from "../SharedVenueBookings/SharedVenueBookings";
import { SharedReviews } from "../SharedReviews/SharedReviews";
import { reservationRecoveryKey, SharedTickets } from "../SharedTickets/SharedTickets";

type SharedEventsPageProps = {
  client: HasuraClient;
  profiles?: Profile[];
  currentAccount?: LocalAccount;
  writesEnabled?: boolean;
  venueBookingsEnabled?: boolean;
  applicationsEnabled?: boolean;
  eventWritesEnabled?: boolean;
  reviewsEnabled?: boolean;
  ticketsEnabled?: boolean;
};

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "loaded"; events: LiveEvent[] };

type ApplicationState =
  | { status: "loading" }
  | { status: "error"; accountId: string; client: HasuraClient; message: string }
  | {
    status: "loaded";
    accountId: string;
    client: HasuraClient;
    applications: GigApplication[];
  };

export function InvitationForm({ application, event, applications, disabled, onInvite }: {
  application: GigApplication;
  event: LiveEvent;
  applications: GigApplication[];
  disabled: boolean;
  onInvite: (offer: { slotId: string; terms: FinancialTerms }) => void;
}) {
  const [type, setType] = useState<FinancialTerms["type"]>("fixed_fee");
  const [error, setError] = useState("");
  const slots = event.slots.filter((slot) => slot.status === "available" &&
    !applications.some((item) => item.invitation?.slotId === slot.id && (item.status === "invited" || item.status === "accepted")));
  if (slots.length === 0) return <p>No slots available for an invitation.</p>;
  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const slotId = String(data.get("slot") ?? "");
    const fee = String(data.get("fee") ?? "").trim();
    const percentageText = String(data.get("percentage") ?? "").trim();
    const basis = data.get("basis");
    const amount = Math.round(Number(fee) * 100);
    const percentage = Number(percentageText);
    if (!slots.some((slot) => slot.id === slotId) ||
      ((type === "fixed_fee" || type === "guaranteed_minimum_plus_percentage") &&
        (!/^\d+(?:\.\d{1,2})?$/.test(fee) || !Number.isSafeInteger(amount) || amount > 2147483647)) ||
      (type !== "fixed_fee" && type !== "no_guarantee" && (!/^\d+(?:\.\d+)?$/.test(percentageText) ||
        !Number.isFinite(percentage) || percentage > 100 || (basis !== "gross" && basis !== "net")))) {
      setError("Choose a slot and enter valid offer terms.");
      return;
    }
    let terms: FinancialTerms;
    if (type === "fixed_fee") terms = { type, amountPence: amount };
    else if (type === "no_guarantee") terms = { type };
    else if (basis === "gross" || basis === "net") {
      if (type === "door_split") terms = { type, bandPercentage: percentage, basis };
      else if (type === "percentage_ticket_revenue") terms = { type, percentage, basis };
      else terms = { type, minimumPence: amount, percentage, basis };
    } else {
      setError("Choose gross or net.");
      return;
    }
    setError("");
    onInvite({ slotId, terms });
  }
  return <form onSubmit={submit} aria-label={`Invitation for ${application.bandName}`}>
    <label>Slot
      <select name="slot" required defaultValue="">
        <option value="" disabled>Choose a slot</option>
        {slots.map((slot) => <option key={slot.id} value={slot.id}>{slot.startTime} · {slot.durationMinutes} minutes</option>)}
      </select>
    </label>
    <label>Deal
      <select value={type} onChange={(e) => {
        const value = e.target.value;
        if (value === "fixed_fee" || value === "percentage_ticket_revenue" ||
          value === "guaranteed_minimum_plus_percentage" || value === "door_split" || value === "no_guarantee") setType(value);
      }}>
        <option value="fixed_fee">Fee</option>
        <option value="percentage_ticket_revenue">Percentage ticket sales</option>
        <option value="guaranteed_minimum_plus_percentage">Fee plus percentage ticket sales</option>
        <option value="door_split">Door split</option>
        <option value="no_guarantee">No guarantee</option>
      </select>
    </label>
    {(type === "fixed_fee" || type === "guaranteed_minimum_plus_percentage") && <label>Fee (£)<input name="fee" type="number" min="0" step="0.01" required /></label>}
    {type !== "fixed_fee" && type !== "no_guarantee" && <>
      <label>Percentage<input name="percentage" type="number" min="0" max="100" step="any" required /></label>
      <label>Percentage basis<select name="basis" defaultValue="" required>
        <option value="" disabled>Choose gross or net</option><option value="gross">Gross</option><option value="net">Net</option>
      </select></label>
    </>}
    {error && <p role="alert">{error}</p>}
    <button type="submit" disabled={disabled}>Invite {application.bandName}</button>
  </form>;
}

function SharedEventsPage({
  client,
  profiles = [],
  currentAccount,
  writesEnabled = false,
  venueBookingsEnabled = writesEnabled,
  applicationsEnabled = writesEnabled,
  eventWritesEnabled = writesEnabled,
  reviewsEnabled = false,
  ticketsEnabled = false,
}: SharedEventsPageProps) {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [filters, setFilters] = useState<EventFilters>({});
  const [creating, setCreating] = useState(false);
  const [editingEvent, setEditingEvent] = useState<LiveEvent>();
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState("");
  const [notice, setNotice] = useState("");
  const [applications, setApplications] = useState<ApplicationState>({
    status: "loading",
  });
  const [applicationAttempt, setApplicationAttempt] = useState(0);
  const [applying, setApplying] = useState(false);
  const [applicationError, setApplicationError] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [managingVenue, setManagingVenue] = useState(false);
  const [managingReviews, setManagingReviews] = useState(false);
  const [viewingTickets, setViewingTickets] = useState(false);
  const [recoveryEvents, setRecoveryEvents] = useState<string[]>([]);
  const [recoveryScanError, setRecoveryScanError] = useState("");
  const [recoveryScanAttempt, setRecoveryScanAttempt] = useState(0);
  const bandId = applicationsEnabled && currentAccount?.accountType === "band"
    ? currentAccount.id
    : undefined;
  const promoterId = applicationsEnabled && currentAccount?.accountType === "promoter"
    ? currentAccount.id
    : undefined;
  const eventPromoterId = eventWritesEnabled &&
    currentAccount?.accountType === "promoter"
    ? currentAccount.id
    : undefined;
  const applicationsAccountId = bandId ?? (reviewing ? promoterId : undefined);
  const availableEvents = state.status === "loaded" ? state.events.filter((event) =>
    event.status === "open" &&
    (!filters.location?.trim() || event.location.toLowerCase().includes(filters.location.trim().toLowerCase())) &&
    (!filters.date || londonDate(event.startsAt) === filters.date)) : [];

  useEffect(() => {
    let active = true;
    setRecoveryEvents([]);
    setRecoveryScanError("");
    if (!viewingTickets || state.status !== "loaded" || currentAccount) return;
    void (async () => {
      if (!client.reservationRecoveryScope) throw new Error("Could not identify the ticketing backend.");
      const scope = await client.reservationRecoveryScope();
      const events = state.events.filter((event) =>
        event.status !== "draft" && (
          sessionStorage.getItem(reservationRecoveryKey(event.id, undefined, scope)) !== null ||
          sessionStorage.getItem(reservationRecoveryKey(event.id)) !== null
        ),
      ).map((event) => event.id);
      if (active) setRecoveryEvents(events);
    })().catch((cause: unknown) => {
      if (active) setRecoveryScanError(`Could not check reservation recovery references: ${cause instanceof Error ? cause.message : "Storage unavailable."}`);
    });
    return () => { active = false; };
  }, [viewingTickets, state, currentAccount, client, recoveryScanAttempt]);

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

  useEffect(() => {
    if (!applicationsAccountId) {
      return;
    }

    let active = true;
    setApplications({ status: "loading" });
    void createEventBookingStore(client).getApplications()
      .then((result) => {
        if (active) {
          setApplications({
            status: "loaded",
            accountId: applicationsAccountId,
            client,
            applications: result,
          });
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setApplications({
            status: "error",
            accountId: applicationsAccountId,
            client,
            message: cause instanceof Error
              ? cause.message
              : "Could not load applications.",
          });
        }
      });

    return () => {
      active = false;
    };
  }, [applicationsAccountId, client, applicationAttempt]);

  async function saveEvent(
    promoter: LocalAccount,
    details: Omit<LiveEvent, "id" | "status" | "promoterId">,
    eventToEdit?: LiveEvent,
  ): Promise<void> {
    const event: LiveEvent = eventToEdit
      ? { ...eventToEdit, ...details }
      : {
        ...details,
        id: crypto.randomUUID(),
        promoterId: promoter.id,
        status: "open",
      };
    const errors = validateEvent(event);
    setPublishError("");
    setNotice("");
    if (errors.length > 0) {
      setPublishError(errors.join(" "));
      return;
    }

    setPublishing(true);
    try {
      if (eventToEdit) {
        await createEventBookingStore(client).edit(event);
      } else {
        await createEventBookingStore(client).publish(event);
      }
      setCreating(false);
      setEditingEvent(undefined);
      setNotice(eventToEdit ? "Event updated." : "Event published.");
      setAttempt((previous) => previous + 1);
    } catch (cause: unknown) {
      const message = cause instanceof Error
        ? cause.message
        : "Event could not be published.";
      setPublishError(
        `${message} The event may have succeeded; check shared events before retrying.`,
      );
      setAttempt((previous) => previous + 1);
    } finally {
      setPublishing(false);
    }
  }

  async function applyForGig(event: LiveEvent): Promise<void> {
    setApplying(true);
    setApplicationError("");
    setNotice("");
    try {
      await createEventBookingStore(client).applyToGig(crypto.randomUUID(), event.id, "");
      setNotice(`Application sent for ${event.title}.`);
    } catch (cause: unknown) {
      const message = cause instanceof Error
        ? cause.message
        : "Application could not be sent.";
      setApplicationError(
        `${message} The application may have succeeded; check your applications before retrying.`,
      );
    } finally {
      setApplying(false);
      setApplicationAttempt((previous) => previous + 1);
    }
  }

  async function updateInvitation(
    application: GigApplication,
    action: "invite" | "accept" | "decline" | "decline_application",
    offer?: { slotId: string; terms: FinancialTerms },
  ): Promise<void> {
    setApplying(true);
    setApplicationError("");
    setNotice("");
    try {
      const store = createEventBookingStore(client);
      if (action === "invite") {
        if (!offer) throw new Error("Choose a slot and valid terms.");
        await store.inviteToSlot(application.id, offer.slotId, offer.terms);
        setNotice(`Invitation sent to ${application.bandName}.`);
      } else if (action === "decline_application") {
        await store.declineMany([application.id]);
        setNotice(`Application declined for ${application.bandName}.`);
      } else {
        await store.respondToInvitation(application.id, action);
        setNotice(action === "accept" ? "Invitation accepted." : "Invitation declined.");
      }
    } catch (cause: unknown) {
      const message = cause instanceof Error
        ? cause.message
        : "Invitation could not be updated.";
      setApplicationError(
        `${message} The change may have succeeded; check applications before retrying.`,
      );
    } finally {
      setApplying(false);
      setApplicationAttempt((previous) => previous + 1);
      setAttempt((previous) => previous + 1);
    }
  }

  async function completeEvent(event: LiveEvent): Promise<void> {
    setApplying(true);
    setApplicationError("");
    setNotice("");
    try {
      await createEventBookingStore(client).complete(event.id);
      setNotice("Event marked as completed.");
    } catch (cause: unknown) {
      const message = cause instanceof Error
        ? cause.message
        : "Event could not be completed.";
      setApplicationError(
        `${message} The change may have succeeded; check shared events before retrying.`,
      );
    } finally {
      setApplying(false);
      setAttempt((previous) => previous + 1);
    }
  }

  return (
    <section className="events-page">
      <p className="eyebrow">Gigs and opportunities</p>
      <h1>Events</h1>
      {writesEnabled ? (
        <p>
          Applications, invitations and confirmed bookings are stored in Hasura.
          {" "}{venueBookingsEnabled
            ? "Venue availability and booking requests are stored in Hasura."
            : "Venue booking requests are not available here yet."}
          {!reviewsEnabled && " Reviews are not available here yet."}
          {!ticketsEnabled && " Ticket reservations are not available here yet."}
        </p>
      ) : (
        <p>
          {eventWritesEnabled
            ? "Events and performance slots are stored in Hasura."
            : "Read-only event preview: events and performance slots are loaded from Hasura."}
          {applicationsEnabled
            ? " Applications, invitations and confirmed bookings are stored in Hasura."
            : " Sign in as a band or promoter to manage applications and bookings."}
          {" "}{venueBookingsEnabled
            ? "Venue availability and booking requests are stored in Hasura."
            : "Venue booking requests are not available here yet."}
          {!reviewsEnabled && " Reviews are not available here yet."}
          {!ticketsEnabled && " Ticket reservations are not available here yet."}
        </p>
      )}
      {reviewsEnabled && currentAccount && (
        <>
          <button type="button" onClick={() => setManagingReviews(true)}>Manage reviews</button>
          {managingReviews && state.status === "loaded" && (
            <SharedReviews key={`${currentAccount.id}:${currentAccount.accountType}`}
              client={client} account={currentAccount} events={state.events} profiles={profiles} />
          )}
        </>
      )}
      {writesEnabled && ticketsEnabled && (
        <>
          <button type="button" onClick={() => setViewingTickets(true)}>View tickets</button>
          {viewingTickets && state.status === "loaded" && (
            <section aria-label="Shared ticketing">
              <h2>Shared ticketing</h2>
             {recoveryScanError && <>
               <p role="alert">{recoveryScanError}</p>
               <button type="button" onClick={() => setRecoveryScanAttempt((previous) => previous + 1)}>
                 Retry recovery check
               </button>
             </>}
              {state.events.filter((event) =>
                (event.status === "open" && Date.parse(event.startsAt) > Date.now()) ||
               (event.status !== "draft" && (currentAccount || recoveryEvents.includes(event.id)))).map((event) => (
                  <SharedTickets key={event.id} client={client} event={event} account={currentAccount} />
                ))}
            </section>
          )}
        </>
      )}
      {eventWritesEnabled && currentAccount?.accountType === "promoter" && (
        <>
          {creating ? (
            <fieldset disabled={publishing}>
              <EventForm
                shared
                promoter={currentAccount}
                onSubmit={(details) => {
                  void saveEvent(currentAccount, details);
                }}
              />
              <button type="button" onClick={() => setCreating(false)}>
                Cancel event creation
              </button>
            </fieldset>
          ) : editingEvent ? (
            <fieldset disabled={publishing}>
              <EventForm
                shared
                key={editingEvent.id}
                promoter={currentAccount}
                initialEvent={editingEvent}
                submitLabel="Save event"
                onSubmit={(details) => {
                  void saveEvent(currentAccount, details, editingEvent);
                }}
              />
              <button type="button" onClick={() => setEditingEvent(undefined)}>
                Cancel event edit
              </button>
            </fieldset>
          ) : (
            <button type="button" onClick={() => setCreating(true)}>
              Create event
            </button>
          )}
        </>
      )}
      {applicationsEnabled && currentAccount?.accountType === "promoter" && (
        <>
          <button type="button" onClick={() => setReviewing(true)}>
            Review applications
          </button>
        </>
      )}
      {venueBookingsEnabled && currentAccount &&
        (currentAccount.accountType === "promoter" || currentAccount.accountType === "venue") && (
          <>
            <button type="button" onClick={() => setManagingVenue(true)}>
              Manage venue bookings
            </button>
            {managingVenue && (
              <SharedVenueBookings
                key={`${currentAccount.id}:${currentAccount.accountType}`}
                client={client}
                account={currentAccount}
                events={state.status === "loaded" ? state.events : []}
                eventsLoading={state.status === "loading"}
                profiles={profiles}
                onEventsChanged={() => setAttempt((previous) => previous + 1)}
              />
            )}
          </>
        )}
      {publishError && <p role="alert">{publishError}</p>}
      {applicationError && <p role="alert">{applicationError}</p>}
      {notice && <p role="status">{notice}</p>}
      {applicationsAccountId && applications.status === "loading" && (
        <p role="status">Loading your applications…</p>
      )}
      {applicationsAccountId && applications.status === "error" &&
        applications.accountId === applicationsAccountId && applications.client === client && (
          <>
            <p role="alert">{applications.message}</p>
            <button type="button" onClick={() =>
              setApplicationAttempt((previous) => previous + 1)}>
              Retry applications
            </button>
          </>
        )}
      {applicationsAccountId && applications.status === "loaded" &&
        applications.accountId === applicationsAccountId &&
        applications.client === client && state.status === "loaded" && (
          <section aria-label={bandId ? "Your invitations and bookings" : "Applications to your events"}>
            <h2>{bandId ? "Your invitations and bookings" : "Applications to your events"}</h2>
            {applications.applications.map((application) => {
              if (bandId && (application.bandId !== bandId ||
                (application.status !== "invited" && application.status !== "accepted"))) {
                return null;
              }
              const event = state.events.find((item) =>
                item.id === application.eventId &&
                (bandId ? application.bandId === bandId : item.promoterId === promoterId));
              const slot = event?.slots.find((item) => item.id === application.invitation?.slotId);
              if (!event || (bandId && !slot && !application.booking)) {
                return bandId ? (
                  <p role="alert" key={application.id}>
                    Invitation details are unavailable. Refresh before responding.
                  </p>
                ) : null;
              }
              return (
                <article key={application.id}>
                  <h3>{event.title}{slot ? ` · ${slot.startTime}` : ""}</h3>
                  <p>{application.bandName} · Application {application.status}</p>
                  {application.message && <p>{application.message}</p>}
                  {application.booking ? (
                    <p>
                      Confirmed booking · {formatFinancialTerms(application.booking.financialTerms)}
                    </p>
                  ) : application.invitation ? <p>{formatFinancialTerms(application.invitation.offeredTerms)}</p> : null}
                  {bandId && application.status === "invited" && (
                    <>
                      <button type="button" disabled={applying || !slot || !application.invitation} onClick={() =>
                        { void updateInvitation(application, "accept"); }}>
                        Accept invitation
                      </button>
                      <button type="button" disabled={applying} onClick={() =>
                        { void updateInvitation(application, "decline"); }}>
                        Decline invitation
                      </button>
                    </>
                  )}
                  {promoterId && application.status === "pending" &&
                    event.status === "open" && (
                      <>
                        <InvitationForm application={application} event={event}
                          applications={applications.applications} disabled={applying}
                          onInvite={(offer) => { void updateInvitation(application, "invite", offer); }} />
                        <button type="button" disabled={applying} onClick={() =>
                          { void updateInvitation(application, "decline_application"); }}>
                          Decline {application.bandName}
                        </button>
                      </>
                    )}
                </article>
              );
            })}
          </section>
        )}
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
          {eventPromoterId && (
            <section aria-label="Your events">
              <h2>Your events</h2>
              {state.events.filter((event) =>
                event.promoterId === eventPromoterId &&
                event.status === "open",
              ).map((event) => (
                <button
                  type="button"
                  key={event.id}
                  onClick={() => {
                    setCreating(false);
                    setEditingEvent(event);
                  }}
                >
                  Edit {event.title}
                </button>
              ))}
            </section>
          )}
          {promoterId && (
            <section aria-label="Complete events">
              {state.events.filter((event) =>
                event.promoterId === promoterId &&
                event.status === "open" &&
                Date.parse(event.startsAt) <= Date.now()
              ).map((event) => (
                <button
                  type="button"
                  key={event.id}
                  disabled={applying}
                  onClick={() => { void completeEvent(event); }}
                >
                  Mark {event.title} complete
                </button>
              ))}
            </section>
          )}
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
            {availableEvents.length === 0 ? (
              <p>
                {state.events.length === 0
                  ? "No events published yet."
                  : "No available gigs match your filters."}
              </p>
            ) : (
              <div className="event-list">
                {availableEvents.map((event) => {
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
                      {bandId && applications.status === "loaded" &&
                        applications.accountId === bandId && applications.client === client &&
                        (() => {
                          const application = applications.applications.find((item) =>
                            item.eventId === event.id && item.bandId === bandId);
                          return application ? <p>Application {application.status}</p> :
                            <button type="button" disabled={applying} onClick={() => { void applyForGig(event); }}>
                              Apply for {event.title}
                            </button>;
                        })()}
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
