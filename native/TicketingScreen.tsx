import { Button, colors, themeStyles } from "./theme";
import { useIsFocused } from "@react-navigation/native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { randomUUID } from "expo-crypto";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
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
type Recovery = { identity: Identity; eventId: string; key: string; reference: string | null };
let recoveryWrites: Promise<void> = Promise.resolve();

function saveRecoveryReference(key: string, reference: string): Promise<void> {
  const task = recoveryWrites.then(async () => {
    const existing = await AsyncStorage.getItem(key);
    if (existing !== null && existing !== reference) {
      throw new Error("Another reservation reference is already saved; check with the organiser.");
    }
    await AsyncStorage.setItem(key, reference);
  });
  recoveryWrites = task.then(() => undefined, () => undefined);
  return task;
}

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
  const [recovery, setRecovery] = useState<Recovery>();
  const [recoveryError, setRecoveryError] = useState("");
  const [recoveryAttempt, setRecoveryAttempt] = useState(0);
  const [receipt, setReceipt] = useState<{
    id: string; typeName: string; quantity: number; totalPence: number;
  }>();
  const [notice, setNotice] = useState<{ text: string; error: boolean }>();
  const [busy, setBusy] = useState(false);
  const operation = useRef<Identity | null>(null);
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  useEffect(() => () => { focusedRef.current = false; }, []);
  const identity = useRef<Identity>({ accountId, accountType, backend });
  if (identity.current.accountId !== accountId || identity.current.accountType !== accountType ||
      identity.current.backend !== backend) {
    identity.current = { accountId, accountType, backend };
  }
  const lastEvent = useRef<{ identity: Identity; eventId: string } | null>(null);
  if (state.status === "loaded" && state.identity === identity.current && state.eventId) {
    lastEvent.current = { identity: identity.current, eventId: state.eventId };
  }
  const recoveryEventId = selectedId ??
    (lastEvent.current?.identity === identity.current ? lastEvent.current.eventId : undefined);
  const recoveryEventRef = useRef(recoveryEventId);
  recoveryEventRef.current = recoveryEventId;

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

  useEffect(() => {
    if (!focused || !accountId || !accountType || !recoveryEventId) return;
    let active = true;
    const requestIdentity = identity.current;
    setRecovery(undefined);
    setRecoveryError("");
    void (async () => {
      const scope = await backend.ticketing.getRecoveryScope();
      const key = `harmonise-native-reservation-reference:${JSON.stringify([
        scope, accountId, accountType, recoveryEventId,
      ])}`;
      const reference = await AsyncStorage.getItem(key);
      if (reference !== null &&
          !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(reference)) {
        throw new Error("The saved reservation reference is invalid. Contact the organiser.");
      }
      if (active) setRecovery({ identity: requestIdentity, eventId: recoveryEventId, key, reference });
    })().catch((error: unknown) => {
      if (active) setRecoveryError(failureMessage(error, "Could not read the reservation recovery reference."));
    });
    return () => { active = false; };
  }, [focused, accountId, accountType, backend, recoveryEventId, recoveryAttempt]);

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
    if ((operation.current && operation.current === identity.current) ||
        !recovery || recovery.identity !== identity.current ||
        recovery.eventId !== recoveryEventId ||
        (recovery.reference !== null && recovery.reference !== request.id)) return;
    const currentIdentity = identity.current;
    const currentRecovery = recovery;
    const sameRequest = () => isCurrent(currentIdentity) && recoveryEventRef.current === currentRecovery.eventId;
    operation.current = currentIdentity;
    setBusy(true);
    setNotice(undefined);
    try {
      try {
        await saveRecoveryReference(currentRecovery.key, request.id);
      } catch (error) {
        if (sameRequest()) setNotice({
          text: `Could not save the reservation recovery reference: ${failureMessage(error, "Storage unavailable.")} ` +
            "The reservation was not sent.", error: true,
        });
        if (sameRequest()) setRecoveryAttempt((value) => value + 1);
        return;
      }
      if (!sameRequest()) return;
      setRecovery({ ...currentRecovery, reference: request.id });
      setPendingReservation(request);
      const result = await backend.ticketing.reserve(
        request.id, request.typeId, request.quantity, request.name, request.email,
      );
      if (sameRequest()) {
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
      if (sameRequest()) setNotice({
        text: `${failureMessage(error, "Reservation request failed.")} The reservation may have succeeded. ` +
          "Retry the same request; do not start a second reservation until its outcome is clear.",
        error: true,
      });
    } finally {
      if (operation.current === currentIdentity) operation.current = null;
      if (identity.current === currentIdentity && recoveryEventRef.current === currentRecovery.eventId) {
        setBusy(false);
        setAttempt((value) => value + 1);
      }
    }
  }

  async function clearRecovery(): Promise<void> {
    if (!recovery || recovery.identity !== identity.current || busy) return;
    const currentRecovery = recovery;
    setBusy(true);
    try {
      await AsyncStorage.removeItem(currentRecovery.key);
      if (isCurrent(currentRecovery.identity) && recoveryEventRef.current === currentRecovery.eventId) {
        setRecovery({ ...currentRecovery, reference: null });
        setPendingReservation(undefined);
        setNotice({ text: receipt?.id === currentRecovery.reference
          ? "Reservation reference saved."
          : "Reference cleared. Check with the organiser before making another reservation.", error: false });
      }
    } catch (error) {
      if (isCurrent(currentRecovery.identity) && recoveryEventRef.current === currentRecovery.eventId) {
        setNotice({ text: `Could not clear the reservation reference: ${failureMessage(error, "Storage unavailable.")}`, error: true });
      }
    } finally {
      if (isCurrent(currentRecovery.identity) && recoveryEventRef.current === currentRecovery.eventId) setBusy(false);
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
  const recoveryReady = recovery?.identity === identity.current && recovery.eventId === recoveryEventId;
  const recoveryPanel = recoveryEventId && <View>
    {recoveryError ? <>
      <Text style={themeStyles.error} accessibilityLiveRegion="polite">{`Could not read the reservation recovery reference: ${recoveryError}`}</Text>
      <Button color={colors.card} title="Retry recovery storage" onPress={() => setRecoveryAttempt((value) => value + 1)} />
    </> : !recoveryReady ? <Text style={themeStyles.text}>Checking reservation recovery…</Text> : recovery.reference && <>
      <Text style={themeStyles.text}>{`Reservation reference: ${recovery.reference}`}</Text>
      {pendingReservation?.id === recovery.reference ?
        <>
          <Button color={colors.card} title="Retry reservation" disabled={busy} onPress={() => { void reserve(pendingReservation); }} />
          <Text style={themeStyles.text}>Clearing the reference does not cancel the reservation and another request may duplicate it.</Text>
          <Button color={colors.card} title="Clear reference after checking with the organiser" disabled={busy}
            onPress={() => { void clearRecovery(); }} />
        </> :
        receipt?.id === recovery.reference ?
        <>
          <Text style={themeStyles.text}>Save your reservation reference before continuing.</Text>
          <Button color={colors.card} title="I saved my reservation reference" disabled={busy}
            onPress={() => { void clearRecovery(); }} />
        </> :
        <>
          <Text style={themeStyles.text}>The reservation may have succeeded. Please contact the organiser before making another reservation.</Text>
          <Button color={colors.card} title="Clear reference after checking with the organiser" disabled={busy}
            onPress={() => { void clearRecovery(); }} />
        </>}
    </>}
  </View>;
  if (!account) return <Text style={themeStyles.text}>Sign in to view tickets.</Text>;
  if (!focused || !current || state.status === "loading") {
    return <ActivityIndicator color={colors.primary} accessibilityLabel="Loading ticketing" />;
  }
  if (state.status === "error") return <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content}>
    <Text style={[themeStyles.text, styles.title]}>Tickets</Text>
    {recoveryPanel}
    <Text style={themeStyles.error} accessibilityLiveRegion="polite">{state.message}</Text>
    <Button color={colors.card} title="Retry tickets" onPress={() => setAttempt((value) => value + 1)} />
  </ScrollView>;
  if (state.events.length === 0) return <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content}>
    <Text style={[themeStyles.text, styles.title]}>Tickets</Text>
    {recoveryPanel}
    <Text style={themeStyles.text}>{accountType === "promoter" ? "No events to manage." : "No events have tickets available."}</Text>
    <Button color={colors.card} title="Refresh tickets" onPress={() => setAttempt((value) => value + 1)} />
  </ScrollView>;

  const selected = state.events.find((event) => event.id === state.eventId);
  if (!selected) return <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content}>
    <Text style={[themeStyles.text, styles.title]}>Tickets</Text>
    {recoveryPanel}
    <Text style={themeStyles.secondaryText}>No ticket information is available for this event.</Text>
    <Button color={colors.card} title="Refresh tickets" onPress={() => setAttempt((value) => value + 1)} />
  </ScrollView>;
  const canReserve = selected.status === "open" && Date.parse(selected.startsAt) > Date.now();
  const owner = accountType === "promoter" && selected.promoterId === accountId;
  const reservedCount = state.inventory.reduce((total, ticket) => total + ticket.reservedQuantity, 0);
  const reservedValue = state.inventory.reduce(
    (total, ticket) => total + ticket.reservedQuantity * ticket.pricePence, 0,
  );

  return <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content}>
    <Text style={[themeStyles.text, styles.title]}>Tickets</Text>
    <Button color={colors.card} title="Refresh tickets" disabled={busy} onPress={() => setAttempt((value) => value + 1)} />
    {state.events.length > 1 && <View style={styles.section} accessibilityLabel="Choose event">
      <Text style={[themeStyles.text, styles.heading]}>Choose an event</Text>
      {state.events.map((item) => <Button color={colors.card} key={item.id} title={item.title}
        disabled={busy} onPress={() => setSelectedId(item.id)} />)}
    </View>}
    <View style={styles.card}>
      <Text style={[themeStyles.text, styles.heading]}>{selected.title}</Text>
      {owner && <Text style={themeStyles.text}>Promoter ticket management</Text>}
      <Text style={themeStyles.text}>{formatLondonEventTime(selected.startsAt)} · {selected.location}</Text>
      <Text style={themeStyles.text}>Reservations only. No payment is collected.</Text>
    </View>
    {notice && <Text style={notice.error ? themeStyles.error : themeStyles.success} accessibilityLiveRegion="polite">{notice.text}</Text>}
    {recoveryPanel}
    {state.canManage && <View style={styles.card} accessibilityLabel="Reservation summary">
      <Text style={[themeStyles.text, styles.heading]}>Reservation summary</Text>
      <Text style={themeStyles.text}>{reservedCount} tickets reserved</Text>
      <Text style={themeStyles.text}>£{(reservedValue / 100).toFixed(2)} reserved value; no payments collected</Text>
      {state.reservations.length === 0 ? <Text style={themeStyles.secondaryText}>No reservations yet.</Text> :
        state.reservations.map((reservation) => (
          <Text style={themeStyles.text} key={reservation.id}>
            {reservation.attendeeName === null ? "Attendee details removed" :
              `${reservation.attendeeName} · ${reservation.attendeeEmail}`} · {reservation.quantity} tickets ·
            £{(reservation.totalPence / 100).toFixed(2)}
          </Text>
        ))}
    </View>}
    {owner && state.participants.length > 0 && <View style={styles.section} accessibilityLabel="Ticketing access">
      <Text style={[themeStyles.text, styles.heading]}>Ticketing access</Text>
      {state.participants.map((participant) => {
        const granted = state.grants.some((grant) => grant.profileId === participant.id && grant.active);
        return <Button color={colors.primary} key={participant.id} disabled={busy}
          title={`${granted ? "Revoke" : "Grant"} ticketing access ${granted ? "from" : "to"} ${participant.label}`}
          onPress={() => { void changeAccess(participant.id, !granted); }} />;
      })}
    </View>}
    {state.inventory.length === 0 ? <Text style={themeStyles.secondaryText}>No ticket types are available.</Text> :
      state.inventory.map((ticket) => <View style={styles.card} key={ticket.id}>
        <Text style={[themeStyles.text, styles.heading]}>{ticket.name}</Text>
        {!!ticket.description && <Text style={themeStyles.text}>{ticket.description}</Text>}
        <Text style={themeStyles.text}>{`£${(ticket.pricePence / 100).toFixed(2)} · ${ticket.remaining} remaining of ${ticket.quantity}`}</Text>
        {ticket.remaining === 0 && <Text style={themeStyles.text}>Sold out</Text>}
        {canReserve && ticket.remaining > 0 && !state.canManage &&
          recoveryReady && recovery.reference === null && (
          <>
            <TextInput underlineColorAndroid="transparent" placeholderTextColor={colors.secondaryText} selectionColor={colors.primary} style={themeStyles.input} accessibilityLabel="Name" value={name} onChangeText={setName}
              placeholder="Your name" editable={!busy} />
            <TextInput underlineColorAndroid="transparent" placeholderTextColor={colors.secondaryText} selectionColor={colors.primary} style={themeStyles.input} accessibilityLabel="Email" value={email} onChangeText={setEmail}
              placeholder="Email address" keyboardType="email-address" autoCapitalize="none" editable={!busy} />
            <TextInput underlineColorAndroid="transparent" placeholderTextColor={colors.secondaryText} selectionColor={colors.primary} style={themeStyles.input} accessibilityLabel="Number of tickets" value={quantity} onChangeText={setQuantity}
              keyboardType="number-pad" editable={!busy} />
            <Button color={colors.primary} title="Reserve tickets" disabled={busy} onPress={() => submitReservation(ticket)} />
          </>
        )}
      </View>)}
    {!!receipt && <View style={styles.card} accessibilityLabel="Reservation confirmation">
      <Text style={[themeStyles.text, styles.heading]}>Reservation confirmed</Text>
      <Text style={themeStyles.text}>Reference: {receipt.id}</Text>
      <Text style={themeStyles.text}>{`${receipt.typeName} · ${receipt.quantity} tickets · £${(receipt.totalPence / 100).toFixed(2)}`}</Text>
      <Text style={themeStyles.secondaryText}>No payment was collected.</Text>
    </View>}
    {state.canManage && <View style={styles.card} accessibilityLabel="Create ticket type">
      <Text style={[themeStyles.text, styles.heading]}>Create ticket type</Text>
      {!canReserve && <Text style={themeStyles.text}>Ticket types cannot be added to this event at this time.</Text>}
      {pendingType ? <>
        <Text style={themeStyles.text}>Request reference: {pendingType.id}</Text>
        <Button color={colors.card} title="Retry ticket type creation" disabled={busy}
          onPress={() => { void createTicketType(pendingType); }} />
      </> : canReserve && <>
        <TextInput underlineColorAndroid="transparent" placeholderTextColor={colors.secondaryText} selectionColor={colors.primary} style={themeStyles.input} accessibilityLabel="Ticket name" value={typeName} onChangeText={setTypeName}
          placeholder="Ticket name" editable={!busy} />
        <TextInput underlineColorAndroid="transparent" placeholderTextColor={colors.secondaryText} selectionColor={colors.primary} style={themeStyles.input} accessibilityLabel="Ticket description" value={typeDescription}
          onChangeText={setTypeDescription} placeholder="Description (optional)" editable={!busy} />
        <TextInput underlineColorAndroid="transparent" placeholderTextColor={colors.secondaryText} selectionColor={colors.primary} style={themeStyles.input} accessibilityLabel="Ticket price (£)" value={typePrice} onChangeText={setTypePrice}
          placeholder="Price in pounds" keyboardType="decimal-pad" editable={!busy} />
        <TextInput underlineColorAndroid="transparent" placeholderTextColor={colors.secondaryText} selectionColor={colors.primary} style={themeStyles.input} accessibilityLabel="Quantity available" value={typeQuantity}
          onChangeText={setTypeQuantity} placeholder="Available quantity" keyboardType="number-pad" editable={!busy} />
        <Button color={colors.primary} title="Create ticket type" disabled={busy} onPress={submitType} />
      </>}
      <Text style={themeStyles.text}>Existing ticket types cannot be edited or deleted by the current backend.</Text>
    </View>}
    {!!notice?.error && <Button color={colors.card} title="Retry tickets" disabled={busy} onPress={() => setAttempt((value) => value + 1)} />}
  </ScrollView>;
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, padding: 24, gap: 14 },
  section: { gap: 8 },
  title: { fontSize: 24, fontWeight: "bold" },
  heading: { fontSize: 18, fontWeight: "bold" },
  card: { padding: 16, gap: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, borderRadius: 8 },
});

export { TicketingScreen };
