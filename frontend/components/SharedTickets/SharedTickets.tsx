import { useEffect, useRef, useState } from "react";
import { createEventBookingStore } from "../../../backend/hasura/eventBookingStore";
import type { HasuraClient } from "../../../backend/hasura/hasuraClient";
import { createSharedTicketStore } from "../../../backend/hasura/ticketStore";
import type { SharedTicketReservation, TicketInventory, TicketingGrant } from "../../../backend/hasura/ticketStore";
import type { LiveEvent, LocalAccount } from "../../../shared.types";

type Props = { client: HasuraClient; event: LiveEvent; account?: LocalAccount };
type Identity = { client: HasuraClient; eventId: string; accountId?: string; accountType?: LocalAccount["accountType"] };
type State = { status: "loading" } | { status: "error"; identity: Identity; message: string } |
  { status: "loaded"; identity: Identity; inventory: TicketInventory[]; orders: SharedTicketReservation[];
    grants: TicketingGrant[]; participants: { id: string; name: string }[]; canManage: boolean };
type PendingReservation = { id: string; typeId: string; quantity: number; name: string; email: string };
type PendingType = { id: string; name: string; description: string; pricePence: number; quantity: number };

function reservationRecoveryKey(eventId: string, account?: LocalAccount, scope?: string) {
  const identity = [eventId, account?.id ?? null, account?.accountType ?? null];
  return `live-music-reservation-reference:${JSON.stringify(scope === undefined ? identity : [scope, ...identity])}`;
}

function SharedTickets({ client, event, account }: Props) {
  const accountId = account?.id;
  const accountType = account?.accountType;
  const owner = accountType === "promoter" && accountId === event.promoterId;
  const identity = useRef<Identity>({ client, eventId: event.id, accountId, accountType });
  if (identity.current.client !== client || identity.current.eventId !== event.id ||
    identity.current.accountId !== accountId || identity.current.accountType !== accountType) {
    identity.current = { client, eventId: event.id, accountId, accountType };
  }
  const mounted = useRef(true);
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean }>();
  const [pendingReservation, setPendingReservation] = useState<PendingReservation>();
  const [pendingType, setPendingType] = useState<PendingType>();
  const [recoveryReference, setRecoveryReference] = useState<string>();
  const [recoveryError, setRecoveryError] = useState("");
  const [recoveryAttempt, setRecoveryAttempt] = useState(0);
  const [recoveryKey, setRecoveryKey] = useState<string>();
  const [legacyReference, setLegacyReference] = useState<string>();
  const [recoveryIdentity, setRecoveryIdentity] = useState<Identity>();

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    setBusy(false);
    setNotice(undefined);
    setPendingReservation(undefined);
    setPendingType(undefined);
  }, [client, event.id, accountId, accountType]);
  useEffect(() => {
    let active = true;
    const requestIdentity = identity.current;
    setRecoveryIdentity(undefined);
    setRecoveryKey(undefined);
    setLegacyReference(undefined);
    setRecoveryReference(undefined);
    setRecoveryError("");
    void (async () => {
      if (!client.reservationRecoveryScope) throw new Error("Could not identify the ticketing backend.");
      const scope = await client.reservationRecoveryScope();
      const key = reservationRecoveryKey(event.id, account, scope);
      const legacy = sessionStorage.getItem(reservationRecoveryKey(event.id, account));
      const reference = sessionStorage.getItem(key);
      if (!active) return;
      setRecoveryKey(key);
      if (legacy !== null) {
        setLegacyReference(legacy);
        setRecoveryError("The backend cannot be determined for an older saved reference. Contact the organiser before clearing it.");
      } else if (reference !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(reference)) {
        setRecoveryError("The saved reservation reference is invalid. Contact the organiser before clearing it.");
      } else {
        setRecoveryReference(reference ?? undefined);
      }
      setRecoveryIdentity(requestIdentity);
    })().catch((cause: unknown) => {
      if (active) {
        setRecoveryError(`Could not read the reservation recovery reference: ${cause instanceof Error ? cause.message : "Storage unavailable."}`);
        setRecoveryIdentity(requestIdentity);
      }
    });
    return () => { active = false; };
  }, [client, event.id, accountId, accountType, recoveryAttempt]);
  useEffect(() => {
    let active = true;
    const requestIdentity = identity.current;
    setState({ status: "loading" });
    const store = createSharedTicketStore(client);
    void Promise.all([
      store.getInventory(event.id),
      accountId ? store.getGrants(event.id) : Promise.resolve([]),
      owner ? createEventBookingStore(client).getConfirmedBookings() : Promise.resolve([]),
    ]).then(async ([inventory, grants, bookings]) => {
      const canManage = owner || grants.some((grant) => grant.profileId === accountId && grant.active);
      const orders = canManage ? await store.getReservations(event.id) : [];
      const participants = [...new Map([
        ...grants.filter((grant) => grant.active)
          .map((grant) => [grant.profileId, { id: grant.profileId, name: grant.profileId }] as const),
        ...bookings.filter((booking) => booking.eventId === event.id)
          .map((booking) => [booking.bandId, { id: booking.bandId, name: booking.bandName }] as const),
        ...(event.venueId ? [[event.venueId, { id: event.venueId, name: event.venueId }] as const] : []),
      ]).values()];
      if (active) {
        setState({ status: "loaded", identity: requestIdentity, inventory, orders, grants, participants, canManage });
        setBusy(false);
      }
    }).catch((cause: unknown) => {
      if (active) {
        setState({ status: "error", identity: requestIdentity,
          message: cause instanceof Error ? cause.message : "Could not load tickets." });
        setBusy(false);
      }
    });
    return () => { active = false; };
  }, [client, event.id, event.venueId, accountId, accountType, owner, attempt]);

  async function setAccess(profileId: string, active: boolean) {
    const operationIdentity = identity.current;
    const sameIdentity = () => mounted.current && identity.current === operationIdentity;
    setBusy(true);
    setNotice(undefined);
    try {
      await createSharedTicketStore(client).setAccess(event.id, profileId, active);
      if (sameIdentity()) setNotice({ text: "Ticketing access updated.", error: false });
    } catch (cause: unknown) {
      if (sameIdentity()) setNotice({
        text: `${cause instanceof Error ? cause.message : "Could not update ticketing access."} ` +
          "The change may have succeeded; check access before retrying.", error: true,
      });
    } finally {
      if (sameIdentity()) setAttempt((previous) => previous + 1);
    }
  }

  async function createType(request: PendingType) {
    const operationIdentity = identity.current;
    const sameIdentity = () => mounted.current && identity.current === operationIdentity;
    setBusy(true);
    setNotice(undefined);
    setPendingType(request);
    try {
      await createSharedTicketStore(client).createType(
        request.id, event.id, request.name, request.pricePence, request.quantity, request.description,
      );
      if (sameIdentity()) {
        setPendingType(undefined);
        setNotice({ text: "Ticket type created.", error: false });
      }
    } catch (cause: unknown) {
      if (sameIdentity()) setNotice({
        text: `${cause instanceof Error ? cause.message : "Could not create ticket type."} ` +
          `The change may have succeeded. Save reference ${request.id} and retry this same request ` +
          "or check ticket types before starting another.", error: true,
      });
    } finally {
      if (sameIdentity()) setAttempt((previous) => previous + 1);
    }
  }

  async function reserve(request: PendingReservation, key: string) {
    const operationIdentity = identity.current;
    const sameIdentity = () => mounted.current && identity.current === operationIdentity;
    setNotice(undefined);
    try {
      sessionStorage.setItem(key, request.id);
    } catch (cause: unknown) {
      setNotice({ text: `Could not save the reservation recovery reference: ${cause instanceof Error ? cause.message : "Storage unavailable."} The reservation was not sent.`, error: true });
      return;
    }
    setRecoveryReference(request.id);
    setBusy(true);
    setPendingReservation(request);
    try {
      const receipt = await createSharedTicketStore(client).reserve(
        request.id, request.typeId, request.quantity, request.name, request.email,
      );
      if (sameIdentity()) {
        setPendingReservation(undefined);
        try {
          sessionStorage.removeItem(key);
          setRecoveryReference(undefined);
          setNotice({ text: `Reservation recorded. Reference ${receipt.id}. No payment was collected.`, error: false });
        } catch (cause: unknown) {
          setNotice({ text: `Reservation recorded. Reference ${receipt.id}. No payment was collected. Could not clear the saved recovery reference: ${cause instanceof Error ? cause.message : "Storage unavailable."}`, error: true });
        }
      }
    } catch (cause: unknown) {
      if (sameIdentity()) setNotice({
        text: `${cause instanceof Error ? cause.message : "Reservation request failed."} ` +
          `The reservation may have succeeded. Save reference ${request.id} and retry this same request ` +
          "or contact the organiser before making another reservation.", error: true,
      });
    } finally {
      if (sameIdentity()) setAttempt((previous) => previous + 1);
    }
  }

  function forgetReference(key: string) {
    try {
      sessionStorage.removeItem(legacyReference !== undefined
        ? reservationRecoveryKey(event.id, account) : key);
      setRecoveryReference(undefined);
      setRecoveryError("");
      setLegacyReference(undefined);
      setPendingReservation(undefined);
      setNotice({ text: "Recovery reference cleared. Check with the organiser before making another reservation.", error: false });
      setRecoveryIdentity(undefined);
      setRecoveryAttempt((previous) => previous + 1);
    } catch (cause: unknown) {
      setRecoveryError(`Could not clear the reservation recovery reference: ${cause instanceof Error ? cause.message : "Storage unavailable."}`);
    }
  }

  if (state.status === "loading" || state.identity !== identity.current) {
    return <p role="status">Loading tickets for {event.title}…</p>;
  }
  if (state.status === "error") {
    return <section aria-label={`Tickets for ${event.title}`}>
      {notice && <p role={notice.error ? "alert" : "status"}>{notice.text}</p>}
      <p role="alert">{state.message}</p>
      <button type="button" onClick={() => setAttempt((previous) => previous + 1)}>Retry ticket loading</button>
    </section>;
  }
  const open = event.status === "open" && Date.parse(event.startsAt) > Date.now();
  const recoveryReady = recoveryIdentity === identity.current;
  return <section aria-label={`Tickets for ${event.title}`}>
    <h3>Tickets for {event.title}</h3>
    <p>Shared reservations. No payment is collected.</p>
    <p>Maximum four tickets per email per event.</p>
    {notice && <p role={notice.error ? "alert" : "status"}>{notice.text}</p>}
    {!recoveryReady && <p role="status">Checking reservation recovery…</p>}
    {recoveryReady && recoveryError && <p role="alert">{recoveryError}</p>}
    {recoveryReady && legacyReference && <p>Older reference: <span>{legacyReference}</span></p>}
    {recoveryReady && recoveryError && <button type="button" onClick={() => setRecoveryAttempt((previous) => previous + 1)}>
      Retry recovery storage
    </button>}
    {recoveryReady && recoveryKey && !recoveryError && pendingReservation && <>
      <button type="button" disabled={busy}
        onClick={() => { void reserve(pendingReservation, recoveryKey); }}>Retry reservation</button>
      <button type="button" disabled={busy}
        onClick={() => setPendingReservation(undefined)}>Edit recovery details</button>
    </>}
    {recoveryReady && recoveryKey && !recoveryError && recoveryReference && !pendingReservation && <form aria-label="Recover reservation" onSubmit={(submission) => {
      submission.preventDefault();
      const data = new FormData(submission.currentTarget);
      void reserve({ id: recoveryReference, typeId: String(data.get("type") ?? ""),
        quantity: Number(data.get("quantity")), name: String(data.get("name") ?? ""),
        email: String(data.get("email") ?? "") }, recoveryKey);
    }}>
      <p>Reservation outcome may be uncertain. Reference: <span>{recoveryReference}</span></p>
      <p>Re-enter the original ticket type, quantity, name and email. Contact the organiser if unsure.</p>
      <label>Ticket type<select name="type" required defaultValue="" disabled={busy}>
        <option value="">Choose a ticket type</option>
        {state.inventory.map((ticket) => <option key={ticket.id} value={ticket.id}>{ticket.name}</option>)}
      </select></label>
      <label>Name<input name="name" autoComplete="name" required disabled={busy} /></label>
      <label>Email<input name="email" type="email" autoComplete="email" required disabled={busy} /></label>
      <label>Number of tickets<input name="quantity" type="number" min="1" max="4"
        step="1" defaultValue="1" required disabled={busy} /></label>
      <button type="submit" disabled={busy}>Retry reservation</button>
    </form>}
    {recoveryReady && recoveryKey && (recoveryReference || recoveryError) && <>
      <p>Clearing a reference does not cancel a reservation and making another may create a duplicate.</p>
      <button type="button" disabled={busy} onClick={() => forgetReference(recoveryKey)}>Clear recovery reference</button>
    </>}
    {state.inventory.length === 0 && <p>No ticket types yet.</p>}
    {state.inventory.map((ticket) => <article key={ticket.id}>
      <h4>{ticket.name}</h4>
      {ticket.description && <p>{ticket.description}</p>}
      <p>£{(ticket.pricePence / 100).toFixed(2)} · {ticket.remaining} remaining</p>
      {open && ticket.remaining > 0 && recoveryReady && recoveryKey && !pendingReservation && !recoveryReference && !recoveryError ? <form aria-label={`Reserve ${ticket.name}`}
        onSubmit={(submission) => {
          submission.preventDefault();
          const data = new FormData(submission.currentTarget);
          void reserve({ id: crypto.randomUUID(), typeId: ticket.id, quantity: Number(data.get("quantity")),
            name: String(data.get("name") ?? ""), email: String(data.get("email") ?? "") }, recoveryKey);
        }}>
        <label>Name<input name="name" autoComplete="name" required disabled={busy} /></label>
        <label>Email<input name="email" type="email" autoComplete="email" required disabled={busy} /></label>
        <label>Number of tickets<input name="quantity" type="number" min="1" max={Math.min(4, ticket.remaining)}
          step="1" defaultValue="1" required disabled={busy} /></label>
        <button type="submit" disabled={busy}>Reserve tickets</button>
      </form> : ticket.remaining === 0 && <p>Sold out</p>}
    </article>)}
    {owner && <section aria-label="Ticketing access">
      <h4>Ticketing access</h4>
      <p>Access includes ticket management and attendee details.</p>
      {state.participants.length === 0 ? <p>No confirmed participants.</p> :
        <ul>{state.participants.map((participant) => {
          const granted = state.grants.some((grant) => grant.profileId === participant.id && grant.active);
          return <li key={participant.id}>
            <button type="button" disabled={busy} onClick={() => { void setAccess(participant.id, !granted); }}>
              {granted ? `Revoke ticketing access from ${participant.name}` :
                `Grant ticketing access to ${participant.name}`}
            </button>
          </li>;
        })}</ul>}
    </section>}
    {state.canManage && <>
      {pendingType && <>
        <button type="button" disabled={busy} onClick={() => { void createType(pendingType); }}>
          Retry ticket type
        </button>
        <button type="button" disabled={busy} onClick={() => setPendingType(undefined)}>
          Stop retrying ticket type
        </button>
      </>}
      {open && !pendingType && <form aria-label="Create ticket type" onSubmit={(submission) => {
        submission.preventDefault();
        const data = new FormData(submission.currentTarget);
        void createType({ id: crypto.randomUUID(), name: String(data.get("name") ?? ""),
          description: String(data.get("description") ?? ""),
          pricePence: Math.round(Number(data.get("price")) * 100), quantity: Number(data.get("quantity")) });
      }}>
        <h4>Create ticket type</h4>
        <label>Ticket name<input name="name" required disabled={busy} /></label>
        <label>Ticket description<textarea name="description" rows={3} disabled={busy} /></label>
        <label>Price (£)<input name="price" type="number" min="0" max="21474836.47"
          step="0.01" required disabled={busy} /></label>
        <label>Quantity available<input name="quantity" type="number" min="1" max="2147483647"
          step="1" required disabled={busy} /></label>
        <button type="submit" disabled={busy}>Create ticket type</button>
      </form>}
      <h4>Reservations</h4>
      {state.orders.length === 0 ? <p>No reservations yet.</p> : <ul>{state.orders.map((order) =>
        <li key={order.id}>{order.attendeeName === null ? "Attendee details removed" :
          `${order.attendeeName} · ${order.attendeeEmail}`} · {order.quantity} tickets</li>)}</ul>}
    </>}
  </section>;
}

export { reservationRecoveryKey, SharedTickets };
