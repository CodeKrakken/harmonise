import { useEffect, useState } from "react";
import { createEventBookingStore } from "../../../backend/hasura/eventBookingStore";
import type { HasuraClient } from "../../../backend/hasura/hasuraClient";
import type { VenueAvailability } from "../../../shared.types";

type State =
  | { client: HasuraClient; venueId: string; availability: VenueAvailability }
  | { client: HasuraClient; venueId: string; error: string };

export function VenueAvailabilityDetails({ availability }: { availability: VenueAvailability }) {
  return <>
    {!availability.calendarEnabled
      ? <p>Open to requests for any date.</p>
      : availability.availableDates.length === 0
        ? <p>No dates currently advertised.</p>
        : <ul>{availability.availableDates.map((date) => <li key={date}>{date}</li>)}</ul>}
    <p>Requests still require venue confirmation.</p>
  </>;
}

export function SharedVenueAvailability({ client, venueId }: { client: HasuraClient; venueId: string }) {
  const [state, setState] = useState<State>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setState(undefined);
    void createEventBookingStore(client).getVenueAvailability(venueId)
      .then((availability) => { if (active) setState({ client, venueId, availability }); })
      .catch((error: unknown) => {
        if (active) setState({ client, venueId, error: error instanceof Error ? error.message : "Could not load availability." });
      });
    return () => { active = false; };
  }, [client, venueId, attempt]);

  return <section aria-label="Venue availability">
    <h2>Venue availability</h2>
    {!state || state.client !== client || state.venueId !== venueId
      ? <p role="status">Loading venue availability…</p>
      : "error" in state
        ? <><p role="alert">{state.error}</p><button type="button" onClick={() => setAttempt((value) => value + 1)}>Retry availability</button></>
        : <VenueAvailabilityDetails availability={state.availability} />}
  </section>;
}
