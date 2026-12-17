import { useIsFocused } from "@react-navigation/native";
import { randomUUID } from "expo-crypto";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Button,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import type { SharedTicketReservation, TicketInventory } from "../backend/hasura/ticketStore";
import { formatLondonEventTime } from "../shared.functions";
import type { LiveEvent, LocalAccount } from "../shared.types";
import type { createNativeBackend } from "./backend";

type NativeBackend = ReturnType<typeof createNativeBackend>;
type TicketingBackend = Pick<NativeBackend, "ticketing"> & {
  marketplace: Pick<NativeBackend["marketplace"], "getEvents" | "getConfirmedBookings">;
};
type Identity = { accountId?: string; accountType?: LocalAccount["accountType"]; backend: TicketingBackend };
type Loaded = {
  status: "loaded";
  identity: Identity;
  events: LiveEvent[];
  eventId?: string;
  inventory: TicketInventory[];
  reservations: SharedTicketReservation[];
  grants: Awaited<ReturnType<TicketingBackend["ticketing"]["getGrants"]>>;
  participants: { id: string; label: string }[];
  canManage: boolean;
};
type State = { status: "loading"; identity: Identity } | {
  status: "error"; identity: Identity; message: string;
} | Loaded;
type PendingType = { id: string; name: string; description: string; pricePence: number; quantity: number };
type PendingReservation = { id: string; typeId: string; quantity: number; name: string; email: string };

function failureMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function TicketingScreen({ account, backend, eventId: requestedEventId, refreshVersion = 0 }: {
  account?: LocalAccount;
  backend: TicketingBackend;
  eventId?: string;
  refreshVersion?: number;
}) {
  const focused = useIsFocused();
  const accountId = account?.id;
  const accountType = account?.accountType;
  const [selectedId, setSelectedId] = useState(requestedEventId);
  const [state, setState] = useState<State>({ status: "loading", identity: { backend } });
  const [attempt, setAttempt] = useState(0);
  const [name, setName] = useState("");
  const [email, setEmail] = useState(account?.email ?? "");
  const [quantity, setQuantity] = useState("1");
  const [typeName, setTypeName] = useState("");
  const [typeDescription, setTypeDescription] = useState("");
  const [typePrice, setTypePrice] = useState("");
  const [typeQuantity, setTypeQuantity] = useState("");
  const [pendingType, setPendingType] = useState<PendingType>();
  const [pendingReservation, setPendingReservation] = useState<PendingReservation>();
  const [receipt, setReceipt] = useState<{
    id: string; typeName: string; quantity: number; totalPence: number;
  }>();
  const [notice, setNotice] = useState<{ text: string; error: boolean }>();
  const [busy, setBusy] = useState(false);
  const operation = useRef<Identity | null>(null);
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  const identity = useRef<Identity>({ accountId, accountType, backend });
  if (identity.current.accountId !== accountId || identity.current.accountType !== accountType ||
      identity.current.backend !== backend) {
    identity.current = { accountId, accountType, backend };
  }

  useEffect(() => {
    setSelectedId(requestedEventId);
  }, [requestedEventId, accountId, accountType]);

  useEffect(() => {
    setName("");
    setEmail(account?.email ?? "");
    setQuantity("1");
    setPendingType(undefined);
    setPendingReservation(undefined);
    setReceipt(undefined);
    setNotice(undefined);
    setBusy(false);
    operation.current = null;
  }, [accountId, accountType, backend, selectedId]);

  useEffect(() => {
    if (!focused || !accountId || !accountType) return;
    let active = true;
    const requestIdentity = identity.current;
    setState({ status: "loading", identity: requestIdentity });
    void (async () => {
      try {
        const allEvents = await backend.marketplace.getEvents();
        if (!active) return;
        const visibleEvents = accountType === "promoter"
          ? allEvents.filter((event) => event.promoterId === accountId)
          : allEvents.filter((event) => event.status === "open" && Date.parse(event.startsAt) > Date.now());
        const chosen = selectedId === undefined
          ? visibleEvents[0]
          : visibleEvents.find((event) => event.id === selectedId);
        if (!chosen) {
          setState({
            status: "loaded", identity: requestIdentity, events: visibleEvents, inventory: [],
            reservations: [], grants: [], participants: [], canManage: false,
          });
          return;
        }
        const owner = accountType === "promoter" && chosen.promoterId === accountId;
        const [inventory, grants, bookings] = await Promise.all([
          backend.ticketing.getInventory(chosen.id),
          backend.ticketing.getGrants(chosen.id),
          owner ? backend.marketplace.getConfirmedBookings() : Promise.resolve([]),
        ]);
        if (!active) return;
        const canManage = owner || grants.some((grant) => grant.profileId === accountId && grant.active);
        const reservations = canManage
          ? await backend.ticketing.getReservations(chosen.id)
          : [];
        const participants = owner ? [...new Map([
          ...bookings.filter((booking) => booking.eventId === chosen.id)
            .map((booking) => [booking.bandId, { id: booking.bandId, label: booking.bandName }] as const),
          ...(chosen.venueId ? [[chosen.venueId, { id: chosen.venueId, label: chosen.venueId }] as const] : []),
        ]).values()] : [];
        if (active) {
          setState({
            status: "loaded", identity: requestIdentity, events: visibleEvents,
            eventId: chosen.id, inventory, reservations, grants, participants, canManage,
          });
        }
      } catch (error) {
        if (active) setState({
          status: "error", identity: requestIdentity,
          message: failureMessage(error, "Could not load ticketing information."),
        });
      }
    })();
    return () => { active = false; };
  }, [focused, accountId, accountType, backend, selectedId, attempt, refreshVersion]);

  function isCurrent(requestIdentity: Identity): boolean {
    return identity.current === requestIdentity && focusedRef.current;
  }

  async function createTicketType(request: PendingType): Promise<void> {
    if ((operation.current && operation.current === identity.current) ||
        state.status !== "loaded" || !state.eventId) return;
    const currentIdentity = identity.current;
    operation.current = currentIdentity;
    setBusy(true);
    setNotice(undefined);
    setPendingType(request);
    try {
      await backend.ticketing.createType(
        request.id, state.eventId, request.name, request.pricePence, request.quantity, request.description,
      );
      if (isCurrent(currentIdentity)) {
        setPendingType(undefined);
        setTypeName("");
        setTypeDescription("");
        setTypePrice("");
        setTypeQuantity("");
        setNotice({ text: "Ticket type created.", error: false });
      }
    } catch (error) {
      if (isCurrent(currentIdentity)) setNotice({
        text: `${failureMessage(error, "Could not create ticket type.")} The request may have succeeded. ` +
          `Retry the same request reference ${request.id} or refresh before starting another.`,
        error: true,
      });
    } finally {
      if (operation.current === currentIdentity) operation.current = null;
      if (isCurrent(currentIdentity)) {
        setBusy(false);
        setAttempt((value) => value + 1);
      }
    }
  }

  async function reserve(request: PendingReservation): Promise<void> {
    if (operation.current && operation.current === identity.current) return;
    const currentIdentity = identity.current;
    operation.current = currentIdentity;
    setBusy(true);
    setNotice(undefined);
    setPendingReservation(request);
    try {
      const result = await backend.ticketing.reserve(
        request.id, request.typeId, request.quantity, request.name, request.email,
      );
      if (isCurrent(currentIdentity)) {
        setPendingReservation(undefined);
        const ticket = state.status === "loaded"
          ? state.inventory.find((item) => item.id === request.typeId)
          : undefined;
        setReceipt({
          id: result.id, typeName: ticket?.name ?? "Ticket", quantity: request.quantity,
          totalPence: (ticket?.pricePence ?? 0) * request.quantity,
        });
        setNotice({ text: "Reservation confirmed. No payment was collected.", error: false });
        setName("");
        setEmail(account?.email ?? "");
        setQuantity("1");
      }
    } catch (error) {
      if (isCurrent(currentIdentity)) setNotice({
        text: `${failureMessage(error, "Reservation request failed.")} The reservation may have succeeded. ` +
          "Retry the same request; do not start a second reservation until its outcome is clear.",
        error: true,
      });
    } finally {
      if (operation.current === currentIdentity) operation.current = null;
      if (isCurrent(currentIdentity)) {
        setBusy(false);
        setAttempt((value) => value + 1);
      }
    }
  }

  async function changeAccess(profileId: string, active: boolean): Promise<void> {
    if ((operation.current && operation.current === identity.current) ||
        state.status !== "loaded" || !state.eventId) return;
    const currentIdentity = identity.current;
    operation.current = currentIdentity;
    setBusy(true);
    setNotice(undefined);
    try {
      await backend.ticketing.setAccess(state.eventId, profileId, active);
      if (isCurrent(currentIdentity)) setNotice({ text: "Ticketing access updated.", error: false });
    } catch (error) {
      if (isCurrent(currentIdentity)) setNotice({
        text: `${failureMessage(error, "Could not update ticketing access.")} Refresh before retrying.`,
        error: true,
      });
    } finally {
      if (operation.current === currentIdentity) operation.current = null;
      if (isCurrent(currentIdentity)) {
        setBusy(false);
        setAttempt((value) => value + 1);
      }
    }
  }

  function submitType(): void {
    if (state.status !== "loaded" || !state.eventId) return;
    const nameValue = typeName.trim();
    const priceValue = typePrice.trim();
    const quantityValue = typeQuantity.trim();
    if (!nameValue) {
      setNotice({ text: "Enter a ticket name.", error: true });
      return;
    }
    if (!/^\d+(?:\.\d{1,2})?$/.test(priceValue)) {
      setNotice({ text: "Enter a valid ticket price in pounds.", error: true });
      return;
    }
    const [wholePounds, pence = ""] = priceValue.split(".");
    const pricePence = Number(wholePounds) * 100 + Number(pence.padEnd(2, "0"));
    if (!Number.isSafeInteger(pricePence) || pricePence > 2_147_483_647) {
      setNotice({ text: "Enter a valid ticket price in pounds.", error: true });
      return;
    }
    if (!/^[1-9]\d*$/.test(quantityValue) || Number(quantityValue) > 2_147_483_647) {
      setNotice({ text: "Enter a positive whole-number ticket quantity.", error: true });
      return;
    }
    void createTicketType({
      id: randomUUID(), name: nameValue, description: typeDescription.trim(),
      pricePence, quantity: Number(quantityValue),
    });
  }

  function submitReservation(ticket: TicketInventory): void {
    if (state.status !== "loaded" || !state.eventId) return;
    const nameValue = name.trim();
    const emailValue = email.trim();
    const requestedQuantity = Number(quantity);
    if (!nameValue) {
      setNotice({ text: "Enter your name.", error: true });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailValue)) {
      setNotice({ text: "Enter a valid email address.", error: true });
      return;
    }
    if (!Number.isSafeInteger(requestedQuantity) || requestedQuantity < 1 ||
        requestedQuantity > 4 || requestedQuantity > ticket.remaining) {
      setNotice({ text: "Choose a quantity within the available quantity (maximum four per reservation).", error: true });
      return;
    }
    void reserve({
      id: randomUUID(), typeId: ticket.id, quantity: requestedQuantity, name: nameValue, email: emailValue,
    });
  }

  const current = account && state.identity.accountId === accountId &&
    state.identity.accountType === accountType && state.identity.backend === backend;
  if (!account) return <Text>Sign in to view tickets.</Text>;
  if (!focused || !current || state.status === "loading") {
    return <ActivityIndicator accessibilityLabel="Loading ticketing" />;
  }
  if (state.status === "error") return <ScrollView contentContainerStyle={styles.content}>
    <Text style={styles.title}>Tickets</Text>
    <Text accessibilityLiveRegion="polite">{state.message}</Text>
    <Button title="Retry tickets" onPress={() => setAttempt((value) => value + 1)} />
  </ScrollView>;
  if (state.events.length === 0) return <ScrollView contentContainerStyle={styles.content}>
    <Text style={styles.title}>Tickets</Text>
    <Text>{accountType === "promoter" ? "No events to manage." : "No events have tickets available."}</Text>
    <Button title="Refresh tickets" onPress={() => setAttempt((value) => value + 1)} />
  </ScrollView>;

  const selected = state.events.find((event) => event.id === state.eventId);
  if (!selected) return <ScrollView contentContainerStyle={styles.content}>
    <Text style={styles.title}>Tickets</Text>
    <Text>No ticket information is available for this event.</Text>
    <Button title="Refresh tickets" onPress={() => setAttempt((value) => value + 1)} />
  </ScrollView>;
  const canReserve = selected.status === "open" && Date.parse(selected.startsAt) > Date.now();
  const owner = accountType === "promoter" && selected.promoterId === accountId;
  const reservedCount = state.inventory.reduce((total, ticket) => total + ticket.reservedQuantity, 0);
  const reservedValue = state.inventory.reduce(
    (total, ticket) => total + ticket.reservedQuantity * ticket.pricePence, 0,
  );

  return <ScrollView contentContainerStyle={styles.content}>
    <Text style={styles.title}>Tickets</Text>
    <Button title="Refresh tickets" disabled={busy} onPress={() => setAttempt((value) => value + 1)} />
    {state.events.length > 1 && <View style={styles.section} accessibilityLabel="Choose event">
      <Text style={styles.heading}>Choose an event</Text>
      {state.events.map((item) => <Button key={item.id} title={item.title}
        disabled={busy} onPress={() => setSelectedId(item.id)} />)}
    </View>}
    <View style={styles.card}>
      <Text style={styles.heading}>{selected.title}</Text>
      {owner && <Text>Promoter ticket management</Text>}
      <Text>{formatLondonEventTime(selected.startsAt)} · {selected.location}</Text>
      <Text>Reservations only. No payment is collected.</Text>
    </View>
    {notice && <Text accessibilityLiveRegion="polite">{notice.text}</Text>}
    {state.canManage && <View style={styles.card} accessibilityLabel="Reservation summary">
      <Text style={styles.heading}>Reservation summary</Text>
      <Text>{reservedCount} tickets reserved</Text>
      <Text>£{(reservedValue / 100).toFixed(2)} reserved value; no payments collected</Text>
      {state.reservations.length === 0 ? <Text>No reservations yet.</Text> :
        state.reservations.map((reservation) => (
          <Text key={reservation.id}>
            {reservation.attendeeName === null ? "Attendee details removed" :
              `${reservation.attendeeName} · ${reservation.attendeeEmail}`} · {reservation.quantity} tickets ·
            £{(reservation.totalPence / 100).toFixed(2)}
          </Text>
        ))}
    </View>}
    {owner && state.participants.length > 0 && <View style={styles.section} accessibilityLabel="Ticketing access">
      <Text style={styles.heading}>Ticketing access</Text>
      {state.participants.map((participant) => {
        const granted = state.grants.some((grant) => grant.profileId === participant.id && grant.active);
        return <Button key={participant.id} disabled={busy}
          title={`${granted ? "Revoke" : "Grant"} ticketing access ${granted ? "from" : "to"} ${participant.label}`}
          onPress={() => { void changeAccess(participant.id, !granted); }} />;
      })}
    </View>}
    {state.inventory.length === 0 ? <Text>No ticket types are available.</Text> :
      state.inventory.map((ticket) => <View style={styles.card} key={ticket.id}>
        <Text style={styles.heading}>{ticket.name}</Text>
        {!!ticket.description && <Text>{ticket.description}</Text>}
        <Text>{`£${(ticket.pricePence / 100).toFixed(2)} · ${ticket.remaining} remaining of ${ticket.quantity}`}</Text>
        {ticket.remaining === 0 && <Text>Sold out</Text>}
        {canReserve && ticket.remaining > 0 && !state.canManage && (
          pendingReservation?.typeId === ticket.id ? <>
            <Text>Reservation reference: {pendingReservation.id}</Text>
            <Button title="Retry reservation" disabled={busy} onPress={() => { void reserve(pendingReservation); }} />
          </> : <>
            <TextInput accessibilityLabel="Name" value={name} onChangeText={setName}
              placeholder="Your name" editable={!busy} />
            <TextInput accessibilityLabel="Email" value={email} onChangeText={setEmail}
              placeholder="Email address" keyboardType="email-address" autoCapitalize="none" editable={!busy} />
            <TextInput accessibilityLabel="Number of tickets" value={quantity} onChangeText={setQuantity}
              keyboardType="number-pad" editable={!busy} />
            <Button title="Reserve tickets" disabled={busy} onPress={() => submitReservation(ticket)} />
          </>
        )}
      </View>)}
    {!!receipt && <View style={styles.card} accessibilityLabel="Reservation confirmation">
      <Text style={styles.heading}>Reservation confirmed</Text>
      <Text>Reference: {receipt.id}</Text>
      <Text>{`${receipt.typeName} · ${receipt.quantity} tickets · £${(receipt.totalPence / 100).toFixed(2)}`}</Text>
      <Text>No payment was collected.</Text>
    </View>}
    {state.canManage && <View style={styles.card} accessibilityLabel="Create ticket type">
      <Text style={styles.heading}>Create ticket type</Text>
      {!canReserve && <Text>Ticket types cannot be added to this event at this time.</Text>}
      {pendingType ? <>
        <Text>Request reference: {pendingType.id}</Text>
        <Button title="Retry ticket type creation" disabled={busy}
          onPress={() => { void createTicketType(pendingType); }} />
      </> : canReserve && <>
        <TextInput accessibilityLabel="Ticket name" value={typeName} onChangeText={setTypeName}
          placeholder="Ticket name" editable={!busy} />
        <TextInput accessibilityLabel="Ticket description" value={typeDescription}
          onChangeText={setTypeDescription} placeholder="Description (optional)" editable={!busy} />
        <TextInput accessibilityLabel="Ticket price (£)" value={typePrice} onChangeText={setTypePrice}
          placeholder="Price in pounds" keyboardType="decimal-pad" editable={!busy} />
        <TextInput accessibilityLabel="Quantity available" value={typeQuantity}
          onChangeText={setTypeQuantity} placeholder="Available quantity" keyboardType="number-pad" editable={!busy} />
        <Button title="Create ticket type" disabled={busy} onPress={submitType} />
      </>}
      <Text>Existing ticket types cannot be edited or deleted by the current backend.</Text>
    </View>}
    {!!notice?.error && <Button title="Retry tickets" disabled={busy} onPress={() => setAttempt((value) => value + 1)} />}
  </ScrollView>;
}

const styles = StyleSheet.create({
  content: { padding: 24, gap: 14 },
  section: { gap: 8 },
  title: { fontSize: 24, fontWeight: "bold" },
  heading: { fontSize: 18, fontWeight: "bold" },
  card: { padding: 16, gap: 8, borderWidth: 1, borderColor: "#cccccc", borderRadius: 8 },
});

export { TicketingScreen };
