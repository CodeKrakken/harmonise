import { Button, colors, themeStyles } from "./theme";
import { useIsFocused } from "@react-navigation/native";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { formatFinancialTerms, londonWallTime, validateEvent } from "../shared.functions";
import type { ConfirmedBooking, FinancialTerms, GigDraft, GigDraftData, LiveEvent, LocalAccount, PerformanceSlot } from "../shared.types";
import type { createNativeBackend } from "./backend";
import { formatDateTime } from "./formatDateTime";
import { formatSlotTime } from "./formatSlotTime";
import { LocationFields } from "./LocationFields";
import { checkManualLocation } from "./locationService";

type Marketplace = Pick<ReturnType<typeof createNativeBackend>["marketplace"], "getEvents" | "getDrafts" | "getConfirmedBookings" | "publish" | "edit" | "cancel" | "saveDraft" | "publishDraft">;
type EditorMarketplace = Pick<Marketplace, "getEvents" | "getDrafts" | "publish" | "edit" | "saveDraft" | "publishDraft">;
type SlotDraft = GigDraftData["slots"][number];
type DateParts = { day: string; month: string; year: string; hour: string; minute: string };
type LoadState = { promoterId?: string; marketplace?: Marketplace } & (
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "loaded"; events: LiveEvent[] }
);
type BookingsState = { promoterId?: string; marketplace?: Marketplace; events?: LiveEvent[] } & (
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "loaded"; bookings: ConfirmedBooking[] }
);

function londonInput(value: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(value));
  const values = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));
  return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`;
}

function slotDraft(slot?: PerformanceSlot): SlotDraft {
  const terms = slot?.financialTerms;
  return {
    id: slot?.id ?? crypto.randomUUID(),
    status: slot?.status ?? "available",
    startTime: slot?.startTime ?? "",
    duration: slot ? String(slot.durationMinutes) : "",
    arrangement: terms?.type ?? "fixed_fee",
    fee: terms?.type === "fixed_fee" ? (terms.amountPence / 100).toFixed(2) : "",
    minimum: terms?.type === "guaranteed_minimum_plus_percentage" ? (terms.minimumPence / 100).toFixed(2) : "",
    percentage: terms?.type === "percentage_ticket_revenue" || terms?.type === "guaranteed_minimum_plus_percentage"
      ? String(terms.percentage) : terms?.type === "door_split" ? String(terms.bandPercentage) : "",
    basis: (terms?.type === "percentage_ticket_revenue" || terms?.type === "guaranteed_minimum_plus_percentage" ||
      terms?.type === "door_split")
      ? terms.basis ?? "" : "",
  };
}

function money(value: string, label: string, currencyCode = "GBP"): number {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value.trim())) throw new Error(`Enter a valid ${label} in ${currencyCode}.`);
  const amount = Math.round(Number(value) * 100);
  if (!Number.isSafeInteger(amount) || amount > 2147483647) throw new Error(`${label} is too large.`);
  return amount;
}

function positiveInteger(value: string, label: string): number {
  if (!/^\d+$/.test(value.trim())) throw new Error(`Enter a valid ${label}.`);
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0 || number > 2147483647) {
    throw new Error(`${label} must be a positive whole number.`);
  }
  return number;
}

function slotTerms(slot: SlotDraft, original?: PerformanceSlot, currencyCode = "GBP"): FinancialTerms {
  if (slot.arrangement === "no_guarantee") return { type: "no_guarantee" };
  if (slot.arrangement === "fixed_fee") return { type: "fixed_fee", amountPence: money(slot.fee, "fixed fee", currencyCode) };
  if (!/^\d+(?:\.\d+)?$/.test(slot.percentage.trim())) throw new Error("Enter a valid percentage.");
  const percentage = Number(slot.percentage);
  if (!Number.isFinite(percentage) || percentage > 100) throw new Error("Percentage must be between 0 and 100.");
  if (slot.arrangement === "door_split") {
    if (!slot.basis) {
      const previous = original?.financialTerms;
      if (previous?.type === "door_split" && !previous.basis && previous.bandPercentage === percentage) return previous;
      throw new Error("Choose gross or net ticket revenue.");
    }
    return { type: "door_split", bandPercentage: percentage, basis: slot.basis };
  }
  if (!slot.basis) throw new Error("Choose gross or net ticket revenue.");
  if (slot.arrangement === "percentage_ticket_revenue") return { type: "percentage_ticket_revenue", percentage, basis: slot.basis };
  return { type: "guaranteed_minimum_plus_percentage", minimumPence: money(slot.minimum, "guaranteed minimum", currencyCode), percentage, basis: slot.basis };
}

function comparableEvent(event: LiveEvent): string {
  return JSON.stringify({ ...event, slots: [...event.slots].sort((a, b) => a.id.localeCompare(b.id)) });
}

function Field({ label, inputLabel, value, onChange, busy, numeric = false, multiline = false, inline = false, decimal = false, currencySymbol }: {
  label: string; value: string; onChange: (value: string) => void; busy: boolean;
  inputLabel?: string; numeric?: boolean; multiline?: boolean; inline?: boolean; decimal?: boolean; currencySymbol?: string;
}) {
  return <View style={styles.field}>
    <Text accessible={false} style={inline ? styles.fieldLabel : themeStyles.text}>{label}</Text>
    <View style={currencySymbol ? styles.currencyInputRow : undefined}>
      {currencySymbol && <Text accessible={false} style={styles.currencySymbol}>{currencySymbol}</Text>}
      <TextInput underlineColorAndroid="transparent" placeholderTextColor={colors.secondaryText} selectionColor={colors.primary}
        accessibilityLabel={inputLabel ?? label} placeholder={inline ? label : undefined} value={value}
        onChangeText={(text) => {
          if (!inline || !numeric || (decimal ? /^\d*(?:\.\d*)?$/ : /^\d*$/).test(text)) onChange(text);
        }} editable={!busy}
        keyboardType={numeric ? inline && !decimal ? "number-pad" : "decimal-pad" : "default"} multiline={multiline}
        style={[themeStyles.input, styles.input, currencySymbol && styles.currencyInput]} />
    </View>
  </View>;
}

const arrangements: { type: FinancialTerms["type"]; symbol: string; label: string }[] = [
  { type: "fixed_fee", symbol: "£", label: "Fee" },
  { type: "percentage_ticket_revenue", symbol: "%", label: "Percentage ticket sales" },
  { type: "guaranteed_minimum_plus_percentage", symbol: "£ + %", label: "Fee plus percentage ticket sales" },
];

function EventEditor({ account, marketplace, initialEvent, initialDraft, onCancel, onSaved, onSaveFailed, focused, inline = false, onBusyChange }: {
  account: LocalAccount; marketplace: EditorMarketplace; initialEvent?: LiveEvent; initialDraft?: GigDraft;
  onCancel: () => void; onSaved: (message: string) => void; onSaveFailed: (message: string) => void;
  focused: boolean; inline?: boolean; onBusyChange?: (busy: boolean) => void;
}) {
  const [eventId] = useState(() => initialEvent?.id ?? initialDraft?.id ?? crypto.randomUUID());
  const [title, setTitle] = useState(initialDraft?.data.title ?? initialEvent?.title ?? "");
  const [description, setDescription] = useState(initialDraft?.data.description ?? initialEvent?.description ?? "");
  const [startsAt, setStartsAt] = useState(initialDraft?.data.startsAt ?? (initialEvent ? londonInput(initialEvent.startsAt).replace("T", " ") : ""));
  const [dateParts, setDateParts] = useState<DateParts>(() => {
    if (initialDraft) return initialDraft.data.dateParts;
    if (!initialEvent) return { day: "", month: "", year: "", hour: "", minute: "" };
    const [date, time] = londonInput(initialEvent.startsAt).split("T");
    const [year, month, day] = date.split("-");
    const [hour, minute] = time.split(":");
    return { day, month, year: year.slice(-2), hour, minute };
  });
  const [yearCentury] = useState(() => initialDraft?.data.yearCentury ?? (initialEvent ? londonInput(initialEvent.startsAt).slice(0, 2) : "20"));
  const [datePlaceholders] = useState(() => {
    const [date, time] = londonInput(new Date(Date.now()).toISOString()).split("T");
    const [year, month, day] = date.split("-");
    const [hour, minute] = time.split(":");
    return { day, month, year: year.slice(-2), hour, minute };
  });
  const [locationDetails, setLocationDetails] = useState(() => {
    const details = initialDraft?.data.locationDetails ?? initialEvent?.locationDetails;
    const legacyLocation = initialDraft?.data.location ?? initialEvent?.location ?? "";
    return details ? { ...details, city: details.city || (!details.venueId ? legacyLocation : "") }
      : { city: legacyLocation, postcode: "" };
  });
  const location = locationDetails.venueName || locationDetails.city;
  const [price, setPrice] = useState(initialDraft?.data.price ?? (initialEvent ? (initialEvent.ticketPricePence / 100).toFixed(2) : ""));
  const [capacity, setCapacity] = useState(initialDraft?.data.capacity ?? (initialEvent ? String(initialEvent.capacity) : ""));
  const [dateBoxHeight, setDateBoxHeight] = useState<number>();
  const [slots, setSlots] = useState<SlotDraft[]>(() => initialDraft?.data.slots ?? (initialEvent
    ? initialEvent.slots.map((slot) => slotDraft(slot)) : [slotDraft()]));
  const [occurrence, setOccurrence] = useState(initialDraft?.data.occurrence ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const saving = useRef(false);
  const mounted = useRef(true);
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  function updateSlot(id: string, changes: Partial<SlotDraft>): void {
    setSlots((current) => current.map((slot) => slot.id === id ? { ...slot, ...changes } : slot));
  }

  const dateInput = inline
    ? Object.values(dateParts).every(Boolean) && dateParts.year.length === 2
      ? `${yearCentury}${dateParts.year}-${dateParts.month.padStart(2, "0")}-${dateParts.day.padStart(2, "0")}T${dateParts.hour.padStart(2, "0")}:${dateParts.minute.padStart(2, "0")}`
      : ""
    : startsAt.trim().replace(" ", "T");
  const editingDraft = !!initialDraft || initialEvent?.status === "draft";
  const canSaveDraft = !initialEvent || editingDraft;

  async function checkUnchanged(): Promise<void> {
    if (initialDraft) {
      const latest = (await marketplace.getDrafts()).find((item) => item.id === initialDraft.id);
      if (!latest || latest.promoterId !== account.id || latest.status !== "draft" ||
        JSON.stringify(latest.data) !== JSON.stringify(initialDraft.data)) {
        throw new Error("This draft changed or is no longer editable. Cancel and reload before editing again.");
      }
    } else if (initialEvent) {
      const latest = (await marketplace.getEvents()).find((item) => item.id === initialEvent.id);
      if (!latest || latest.promoterId !== account.id || latest.status !== initialEvent.status ||
        comparableEvent(latest) !== comparableEvent(initialEvent)) {
        throw new Error("This event changed or is no longer editable. Cancel and reload your events before editing again.");
      }
    }
  }

  async function saveDraft(): Promise<void> {
    if (saving.current || account.accountType !== "promoter" || !canSaveDraft) return;
    saving.current = true;
    setBusy(true);
    onBusyChange?.(true);
    setError("");
    try {
      await checkUnchanged();
      await marketplace.saveDraft(eventId, {
        title, description, startsAt, dateParts, yearCentury, location, locationDetails, price, capacity, occurrence, slots,
      });
      onSaved("Draft saved.");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Could not save the draft.";
      const explanation = `${message} If a save was attempted, check your events before retrying.`;
      if (mounted.current) setError(explanation);
      if (!mounted.current || !focusedRef.current) onSaveFailed(explanation);
    } finally {
      saving.current = false;
      onBusyChange?.(false);
      if (mounted.current) setBusy(false);
    }
  }

  async function save(): Promise<void> {
    if (saving.current || account.accountType !== "promoter") return;
    setError("");
    let event: LiveEvent;
    try {
      const time = londonWallTime(dateInput);
      if (time.status === "invalid") throw new Error(inline
        ? "Enter a valid London date and time as DD/MM/YY HH:MM."
        : "Enter a valid London date and time as YYYY-MM-DD HH:MM.");
      if (time.status === "skipped") throw new Error("This London time does not exist when the clocks go forward.");
      const originalTime = initialEvent && londonInput(initialEvent.startsAt) === dateInput
        ? initialEvent.startsAt : undefined;
      const originalMinute = originalTime
        ? new Date(Math.floor(Date.parse(originalTime) / 60000) * 60000).toISOString() : "";
      const selected = occurrence || originalMinute;
      if (time.status === "ambiguous" && !time.instants.includes(selected)) {
        throw new Error("This London time occurs twice. Choose an occurrence.");
      }
      const instant = time.status === "unique" ? time.instant : selected;
      const resolved = originalTime && (!occurrence || occurrence === originalMinute) ? originalTime : instant;
      if ((!initialEvent || editingDraft) && Date.parse(resolved) <= Date.now()) throw new Error("Choose a future event date and time.");
      if ((!initialEvent || editingDraft) && slots.length === 0) throw new Error("Add a performance slot.");
      event = {
        ...(initialEvent ?? { id: eventId, promoterId: account.id, status: "open" as const }),
        title: title.trim(), description: description.trim(), startsAt: resolved,
        location: location.trim(), locationDetails, ticketPricePence: money(price, "ticket price", locationDetails.currencyCode),
        capacity: positiveInteger(capacity, "Capacity"),
        slots: slots.map((slot) => ({
          id: slot.id, status: slot.status,
          startTime: slot.startTime.includes(":") && slot.startTime.split(":").every(Boolean)
            ? slot.startTime.split(":").map((part) => part.padStart(2, "0")).join(":") : slot.startTime.trim(),
          durationMinutes: positiveInteger(slot.duration, "Slot duration"),
          financialTerms: slotTerms(slot, initialEvent?.slots.find((original) => original.id === slot.id), locationDetails.currencyCode),
        })),
      };
      const errors = validateEvent(event);
      if (errors.length) throw new Error(errors.join(" "));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Check the event details.");
      return;
    }

    saving.current = true;
    setBusy(true);
    onBusyChange?.(true);
    let saveAttempted = false;
    try {
      const unchangedLegacyLocation = initialEvent && !initialEvent.locationDetails &&
        locationDetails.city === initialEvent.location && !locationDetails.postcode && !locationDetails.venueId;
      if (!locationDetails.venueId && !unchangedLegacyLocation) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10_000);
        let checked: Awaited<ReturnType<typeof checkManualLocation>>;
        try {
          checked = await checkManualLocation(locationDetails.city, locationDetails.postcode, controller.signal);
        } catch (cause) {
          if (controller.signal.aborted) throw new Error("Location check timed out. Try again.");
          throw cause;
        } finally {
          clearTimeout(timeout);
        }
        if (checked.match === "uncertain" && !acceptUnverifiedLocation) {
          setUnverifiedLocation(true);
          setError("The location service could not confirm this city and postcode match. Check them before continuing.");
          return;
        }
        event = {
          ...event,
          location: checked.city,
          locationDetails: {
            ...locationDetails,
            city: checked.city,
            postcode: checked.postcode,
            currencyCode: checked.currencyCode,
            currencySymbol: checked.currencySymbol,
          },
        };
      }
      await checkUnchanged();
      saveAttempted = true;
      if (editingDraft) {
        await marketplace.publishDraft(event);
      } else if (initialEvent) {
        await marketplace.edit(event);
      } else {
        await marketplace.publish(event);
      }
      onSaved(initialEvent && !editingDraft ? "Event updated." : "Event published.");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Could not save the event.";
      const explanation = saveAttempted ? `${message} If a save was attempted, check your events before retrying.` : message;
      if (mounted.current) setError(explanation);
      if (!mounted.current || !focusedRef.current) onSaveFailed(explanation);
    } finally {
      saving.current = false;
      onBusyChange?.(false);
      if (mounted.current) setBusy(false);
    }
  }

  const time = londonWallTime(dateInput);
  return <View style={styles.section}>
    {!inline && <>
      <Text style={[themeStyles.text, styles.heading]}>{initialEvent ? "Edit event" : "Create event"}</Text>
      <Text style={themeStyles.text}>Publishing as {account.username}</Text>
    </>}
    <Field label="Event title" value={title} onChange={setTitle} busy={busy} inline={inline} />
    <Field label="Description" value={description} onChange={setDescription} busy={busy} multiline inline={inline} />
    {inline ? <View style={styles.dateRow}>
      {([["day", "month", "year"], ["hour", "minute"]] as const).map((parts, group) =>
        <View key={parts[0]} style={styles.dateGroup}>
          {parts.map((part, index) => <View key={part} style={styles.dateItem}>
            {index > 0 && <View style={[styles.dateSeparator, { height: dateBoxHeight ?? 44 }]}>
              <Text accessible={false} style={themeStyles.text}>{group === 0 ? "/" : ":"}</Text>
            </View>}
            <View style={[styles.field, { width: dateBoxHeight ?? 44 }]}>
              <Text accessible={false} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}
                style={[styles.fieldLabel, styles.dateLabel]}>{part[0].toUpperCase() + part.slice(1)}</Text>
              <TextInput accessibilityLabel={`Event ${part} (London time)`} placeholder={datePlaceholders[part]}
                placeholderTextColor={colors.secondaryText} selectionColor={colors.primary} underlineColorAndroid="transparent"
                value={dateParts[part]} editable={!busy} keyboardType="number-pad" maxLength={2}
                onLayout={part === "day" ? (event) => {
                  const height = event.nativeEvent.layout.height;
                  if (height > 0) setDateBoxHeight(height);
                } : undefined}
                onChangeText={(value) => {
                  if (!/^\d*$/.test(value) || value.length > 2) return;
                  setDateParts((previous) => ({ ...previous, [part]: value }));
                  setOccurrence("");
                }} style={[themeStyles.input, styles.dateInput, dateBoxHeight !== undefined && { width: dateBoxHeight }]} />
            </View>
          </View>)}
        </View>)}
    </View> : <Field label="London date and time (YYYY-MM-DD HH:MM)" value={startsAt} busy={busy}
      onChange={(value) => { setStartsAt(value); setOccurrence(""); }} />}
    {time.status === "ambiguous" && time.instants.map((instant, index) =>
      <Button color={colors.card} key={instant} title={`${index === 0 ? "First" : "Second"} occurrence (${formatDateTime(instant)})`}
        accessibilityState={{ selected: occurrence === instant }} disabled={busy} onPress={() => setOccurrence(instant)} />)}
    {occurrence !== "" && <Text style={themeStyles.text}>Selected: {time.status === "ambiguous" && time.instants[1] === occurrence ? "Second" : "First"} occurrence ({formatDateTime(occurrence)})</Text>}
    <LocationFields value={locationDetails} onChange={(value) => {
      setLocationDetails(value);
      if (value.city !== locationDetails.city || value.postcode !== locationDetails.postcode ||
        value.venueId !== locationDetails.venueId) {
        setUnverifiedLocation(false);
        setAcceptUnverifiedLocation(false);
      }
    }} busy={busy} inline={inline} />
    {unverifiedLocation && <Button color={colors.card} title="Use unverified location" disabled={busy}
      onPress={() => {
        setAcceptUnverifiedLocation(true);
        setUnverifiedLocation(false);
        setError("Location not verified. Publish again to continue.");
      }} />}
    <Field label={`Ticket price${locationDetails.currencySymbol ? ` (${locationDetails.currencySymbol})` : ""}`}
      inputLabel={`Ticket price (${locationDetails.currencyCode ?? "GBP"})`} value={price} onChange={setPrice} busy={busy}
      numeric inline={inline} decimal={!!initialEvent} currencySymbol={locationDetails.currencySymbol} />
    <Field label="Capacity" value={capacity} onChange={setCapacity} busy={busy} numeric inline={inline} />
    {slots.map((slot, index) => {
      const prefix = `Slot ${index + 1}`;
      return <View key={slot.id} style={styles.card}>
        <Text style={[themeStyles.text, styles.heading]}>{prefix}</Text>
        <View style={styles.slotTimeRow}>
          <View style={styles.dateGroup}>
            {(["hour", "minute"] as const).map((part, partIndex) => <View key={part} style={styles.dateItem}>
              {partIndex === 1 && <View style={[styles.dateSeparator, { height: dateBoxHeight ?? 44 }]}>
                <Text accessible={false} style={themeStyles.text}>:</Text>
              </View>}
              <View style={[styles.field, { width: dateBoxHeight ?? 44 }]}>
                <Text accessible={false} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}
                  style={[styles.fieldLabel, styles.dateLabel]}>{part === "hour" ? "Hour" : "Minute"}</Text>
                <TextInput accessibilityLabel={`${prefix} start ${part}`} placeholder={part === "hour" ? "HH" : "MM"}
                  placeholderTextColor={colors.secondaryText} selectionColor={colors.primary} underlineColorAndroid="transparent"
                  value={slot.startTime.split(":")[partIndex] ?? ""} editable={!busy} keyboardType="number-pad" maxLength={2}
                  onLayout={index === 0 && partIndex === 0 ? (event) => {
                    const height = event.nativeEvent.layout.height;
                    if (height > 0) setDateBoxHeight(height);
                  } : undefined}
                  onChangeText={(value) => {
                    if (!/^\d*$/.test(value) || value.length > 2) return;
                    const parts = slot.startTime.split(":");
                    parts[partIndex] = value;
                    updateSlot(slot.id, { startTime: `${parts[0] ?? ""}:${parts[1] ?? ""}` });
                  }} style={[themeStyles.input, styles.dateInput, dateBoxHeight !== undefined && { width: dateBoxHeight }]} />
              </View>
            </View>)}
          </View>
          <View style={styles.slotValueField}>
            <Field label="Duration (minutes)" inputLabel={`${prefix} duration (minutes)`}
              value={slot.duration} busy={busy} numeric inline={inline}
              onChange={(value) => updateSlot(slot.id, { duration: value })} />
          </View>
        </View>
        <Text style={inline ? styles.fieldLabel : themeStyles.text}>Fee</Text>
        <View style={styles.buttonRow}>
          {arrangements.map((item) => <Button color={colors.card} key={item.type}
            title={item.symbol.replace("£", locationDetails.currencySymbol ?? "Fee")}
            accessibilityLabel={`${prefix}: ${item.label}`} style={styles.rowButton} fitText disabled={busy}
            accessibilityState={{ selected: slot.arrangement === item.type }}
            onPress={() => updateSlot(slot.id, { arrangement: item.type })} />)}
        </View>
        <Text style={themeStyles.secondaryText}>
          {arrangements.find((item) => item.type === slot.arrangement)?.label ??
            (slot.arrangement === "door_split" ? "Existing terms: Door split" : "Existing terms: No guarantee")}
        </Text>
        <View style={styles.slotTermsRow}>
          {(slot.arrangement === "fixed_fee" || slot.arrangement === "guaranteed_minimum_plus_percentage") &&
            <View style={styles.slotValueField}>
              <Field label="Fee" inputLabel={`${prefix} ${slot.arrangement === "fixed_fee" ? "fixed fee" : "guaranteed minimum"} (${locationDetails.currencyCode ?? "GBP"})`}
                value={slot.arrangement === "fixed_fee" ? slot.fee : slot.minimum} busy={busy} numeric inline={inline} decimal={!!initialEvent}
                currencySymbol={locationDetails.currencySymbol}
                onChange={(value) => updateSlot(slot.id, slot.arrangement === "fixed_fee" ? { fee: value } : { minimum: value })} />
            </View>}
          {slot.arrangement !== "fixed_fee" && slot.arrangement !== "no_guarantee" &&
            <View style={styles.slotValueField}>
              <Field label="Percentage" inputLabel={`${prefix} percentage`} value={slot.percentage}
                busy={busy} numeric inline={inline} decimal={!!initialEvent}
                onChange={(value) => updateSlot(slot.id, { percentage: value })} />
            </View>}
          {(slot.arrangement === "percentage_ticket_revenue" || slot.arrangement === "guaranteed_minimum_plus_percentage" ||
            slot.arrangement === "door_split") &&
            <View style={styles.slotValueField}>
              <Text style={inline ? styles.fieldLabel : themeStyles.text}>Basis</Text>
              <View style={styles.buttonRow}>
                {(["gross", "net"] as const).map((basis) => <Button key={basis} color={colors.card}
                  title={basis === "gross" ? "Gross" : "Net"} style={styles.rowButton} fitText disabled={busy}
                  accessibilityLabel={`${prefix} ${basis} ticket revenue`}
                  accessibilityState={{ selected: slot.basis === basis }}
                  onPress={() => updateSlot(slot.id, { basis })} />)}
              </View>
            </View>}
        </View>
      </View>;
    })}
    {!!error && <Text style={themeStyles.error} accessibilityLiveRegion="polite">{error}</Text>}
    {busy && <ActivityIndicator color={colors.primary} accessibilityLabel="Saving event" />}
    <View style={styles.buttonRow}>
      <Button color={colors.amberButton} title="Add slot" style={styles.rowButton} fitText disabled={busy}
        onPress={() => setSlots((current) => [...current, slotDraft()])} />
      {canSaveDraft && <Button color={colors.card} title="Save draft" style={styles.rowButton} fitText disabled={busy}
        onPress={() => void saveDraft()} />}
      <Button color={colors.successButton} style={styles.rowButton} fitText
        title={initialEvent && !editingDraft ? "Save" : inline ? "Publish" : "Publish event"} disabled={busy} onPress={() => void save()} />
    </View>
    {!inline && <Button color={colors.card} title="Cancel editing" disabled={busy} onPress={onCancel} />}
  </View>;
}

function ManageEventsScreen({ account, marketplace, onEventChanged, onSaveFailed, active = true,
  eventId, startCreating = false, onViewApplications, onViewBookings, embedded = false, onEditInPlace }: {
  account: LocalAccount | undefined; marketplace: Marketplace; onEventChanged: (message?: string) => void;
  onSaveFailed: (message: string) => void;
  active?: boolean; embedded?: boolean;
  eventId?: string; startCreating?: boolean;
  onViewApplications?: (eventId: string, view: "all" | "invitations") => void;
  onViewBookings?: (eventId: string) => void;
  onEditInPlace?: (event: LiveEvent) => void;
}) {
  const screenFocused = useIsFocused();
  const focused = screenFocused && active;
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [bookingsState, setBookingsState] = useState<BookingsState>({ status: "loading" });
  const [bookingsAttempt, setBookingsAttempt] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [editor, setEditor] = useState<{ kind: "create" } | { kind: "edit"; event: LiveEvent }>();
  const [notice, setNotice] = useState("");
  const [noticeIsError, setNoticeIsError] = useState(false);
  const [cancelId, setCancelId] = useState<string>();
  const [cancelling, setCancelling] = useState(false);
  const promoterId = account?.accountType === "promoter" ? account.id : undefined;
  const mounted = useRef(true);
  const working = useRef(false);
  const reloadAfterCancellation = useRef(false);
  const identity = useRef({ promoterId, marketplace, focused });
  identity.current = { promoterId, marketplace, focused };

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    working.current = false;
    reloadAfterCancellation.current = false;
    setCancelId(undefined);
    setCancelling(false);
    setNotice("");
    setEditor(startCreating && !eventId ? { kind: "create" } : undefined);
  }, [promoterId, marketplace, eventId, startCreating]);

  useEffect(() => {
    if (!focused || !promoterId) return;
    let active = true;
    setState({ status: "loading", promoterId, marketplace });
    void marketplace.getEvents().then((events) => {
      if (active) {
        setState({ status: "loaded", promoterId, marketplace, events: events.filter((event) => event.promoterId === promoterId) });
        if (reloadAfterCancellation.current) {
          reloadAfterCancellation.current = false;
          working.current = false;
          setCancelling(false);
        }
      }
    }).catch((cause: unknown) => {
      if (active) setState({ status: "error", promoterId, marketplace,
        message: cause instanceof Error ? cause.message : "Could not load your events." });
    });
    return () => { active = false; };
  }, [focused, promoterId, marketplace, attempt]);

  useEffect(() => {
    if (!focused || !promoterId || state.status !== "loaded" || state.promoterId !== promoterId ||
      state.marketplace !== marketplace || !state.events.some((event) => event.slots.some((slot) => slot.status === "filled"))) return;
    let active = true;
    const events = state.events;
    setBookingsState({ status: "loading", promoterId, marketplace, events });
    void marketplace.getConfirmedBookings().then((bookings) => {
      if (active) setBookingsState({ status: "loaded", promoterId, marketplace, events,
        bookings: bookings.filter((booking) => booking.promoterId === promoterId && booking.status === "confirmed") });
    }).catch((cause: unknown) => {
      if (active) setBookingsState({ status: "error", promoterId, marketplace, events,
        message: cause instanceof Error ? cause.message : "Could not load confirmed bands." });
    });
    return () => { active = false; };
  }, [focused, promoterId, marketplace, state, bookingsAttempt]);

  async function cancelEvent(eventId: string): Promise<void> {
    if (working.current || !focused || !promoterId || cancelId !== eventId ||
      state.status !== "loaded" || state.promoterId !== promoterId || state.marketplace !== marketplace) return;
    const event = state.events.find((item) => item.id === eventId && item.promoterId === promoterId);
    if (!event || (event.status !== "draft" && event.status !== "open")) return;
    working.current = true;
    setCancelling(true);
    setNotice("");
    setNoticeIsError(false);
    const isCurrent = () => identity.current.promoterId === promoterId &&
      identity.current.marketplace === marketplace;
    let failure = "";
    try {
      await marketplace.cancel(eventId);
      if (isCurrent() && mounted.current) setNotice("Event cancelled. Related bookings and active requests were cancelled.");
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : "Could not cancel the event.";
      failure = `${reason} The cancellation may have succeeded; refresh events before retrying.`;
      if (isCurrent() && mounted.current) {
        setNoticeIsError(true);
        setNotice(failure);
      }
    } finally {
      if (isCurrent()) {
        if (mounted.current) {
          reloadAfterCancellation.current = true;
          setCancelId(undefined);
          setState({ status: "loading", promoterId, marketplace });
          setAttempt((value) => value + 1);
        }
        onEventChanged(failure ? undefined : "Event cancelled. Related bookings and active requests were cancelled.");
        if (failure && (embedded || !mounted.current || !identity.current.focused)) onSaveFailed(failure);
      }
    }
  }

  if (!account) return <ActivityIndicator color={colors.primary} accessibilityLabel="Loading account" />;
  if (!promoterId) return <View style={styles.content}><Text style={themeStyles.text}>Only promoters can manage events.</Text></View>;
  const current = state.promoterId === promoterId && state.marketplace === marketplace;
  const bookingsCurrent = state.status === "loaded" && bookingsState.promoterId === promoterId &&
    bookingsState.marketplace === marketplace && bookingsState.events === state.events;
  const visibleEvents = state.status === "loaded"
    ? state.events.filter((event) => !eventId || event.id === eventId) : [];

  const content = <>
    {editor && current ? <EventEditor key={editor.kind === "edit" ? editor.event.id : "new"} account={account}
      marketplace={marketplace} initialEvent={editor.kind === "edit" ? editor.event : undefined}
      onSaveFailed={onSaveFailed} focused={focused}
      onCancel={() => { setEditor(undefined); setAttempt((value) => value + 1); }}
      onSaved={(message) => {
        onEventChanged(message);
        if (mounted.current) {
          setEditor(undefined);
          setNoticeIsError(false);
          setNotice(message);
          setAttempt((value) => value + 1);
        }
      }} /> : <>
      {!!notice && <Text style={noticeIsError ? themeStyles.error : themeStyles.success}
        accessibilityLiveRegion="polite">{notice}</Text>}
      {!eventId && <Button color={colors.primary} title="Create event" disabled={cancelling} onPress={() => { setNotice(""); setEditor({ kind: "create" }); }} />}
      {cancelling && <ActivityIndicator color={colors.primary} accessibilityLabel="Cancelling event" />}
      {(!current || state.status === "loading") && <ActivityIndicator color={colors.primary} accessibilityLabel="Loading your events" />}
      {current && state.status === "error" && <View style={styles.section}>
        <Text style={themeStyles.error} accessibilityLiveRegion="polite">{state.message}</Text>
        <Button color={colors.card} title="Retry loading events" onPress={() => setAttempt((value) => value + 1)} />
      </View>}
      {current && bookingsCurrent && bookingsState.status === "error" && <View style={styles.section}>
        <Text style={themeStyles.error} accessibilityLiveRegion="polite">Could not load confirmed bands: {bookingsState.message}</Text>
        <Button color={colors.card} title="Retry loading confirmed bands" onPress={() => setBookingsAttempt((value) => value + 1)} />
      </View>}
      {current && state.status === "loaded" && (visibleEvents.length === 0
        ? <Text style={eventId ? themeStyles.error : themeStyles.text}>{eventId
          ? "This gig is unavailable or does not belong to your account." : "You have not published any events."}</Text>
        : visibleEvents.map((event) => <View key={event.id} style={embedded ? styles.section : styles.card}
          pointerEvents={embedded ? "box-none" : undefined}>
          {!embedded && <>
            <Text style={[themeStyles.text, styles.heading, styles.centred]}>{event.title}</Text>
            <Text style={[themeStyles.text, styles.centred]}>{formatDateTime(event.startsAt)}</Text>
            <Text style={[themeStyles.text, styles.centred]}>{event.location}</Text>
            <Text style={[themeStyles.text, styles.centred,
              event.status === "open" ? themeStyles.success : event.status === "cancelled" ? themeStyles.error : undefined]}>
              {event.status === "open" || event.status === "cancelled" ? event.status.toUpperCase() : event.status}
            </Text>
          </>}
          {event.slots.map((slot) => <View key={slot.id} style={styles.field} pointerEvents={embedded ? "box-none" : undefined}>
            {embedded ? <>
              <Text pointerEvents="none" style={themeStyles.text}>{formatSlotTime(slot)} - {slot.status === "available" ? "TBC"
                : slot.status === "filled" ? !bookingsCurrent || bookingsState.status === "loading" ? "Loading confirmed band..."
                  : bookingsState.status === "error" ? "Confirmed band unavailable"
                    : bookingsState.bookings.find((booking) => booking.eventId === event.id && booking.slotId === slot.id)?.bandName
                      || "Confirmed band unavailable"
                  : "Cancelled"}</Text>
            </> : <>
            <Text style={themeStyles.text}>{slot.status === "available" ? "[TBC]"
              : slot.status === "filled" ? !bookingsCurrent || bookingsState.status === "loading" ? "Loading confirmed band..."
                : bookingsState.status === "error" ? "Confirmed band unavailable."
                  : bookingsState.bookings.find((booking) => booking.eventId === event.id && booking.slotId === slot.id)?.bandName
                    || "Confirmed band unavailable."
                : slot.status}</Text>
            <Text style={themeStyles.text}>{formatSlotTime(slot)} - {formatFinancialTerms(slot.financialTerms)}</Text>
            </>}
          </View>)}
          {onViewApplications && <>
            <Button color={colors.card} title="Applications" onPress={() => onViewApplications(event.id, "all")} />
            <Button color={colors.card} title="Invitations" onPress={() => onViewApplications(event.id, "invitations")} />
          </>}
          {onViewBookings && <Button color={colors.card} title="Confirmed bookings" onPress={() => onViewBookings(event.id)} />}
          {(event.status === "draft" || event.status === "open") && (cancelId === event.id
            ? <>
              <Text style={themeStyles.text}>Are you sure? Bookings, applications and requests will also be cancelled.</Text>
              <View style={styles.buttonRow}>
                <Button color={colors.primary} title={embedded ? "Confirm" : `Confirm cancellation of ${event.title}`}
                  accessibilityLabel={`Confirm cancellation of ${event.title}`} style={styles.rowButton} disabled={cancelling}
                  onPress={() => void cancelEvent(event.id)} />
                <Button color={colors.card} title={embedded ? "Keep" : "Keep event"} style={styles.rowButton}
                  disabled={cancelling} onPress={() => setCancelId(undefined)} />
              </View>
            </>
            : <View style={styles.buttonRow}>
              {(event.status === "open" || event.status === "draft") && <Button color={colors.primary} title={embedded ? "Edit" : `Edit ${event.title}`}
                accessibilityLabel={`Edit ${event.title}`} style={styles.rowButton} disabled={cancelling}
                onPress={() => { setNotice(""); if (onEditInPlace) onEditInPlace(event); else setEditor({ kind: "edit", event }); }} />}
              <Button color={colors.card} title={embedded ? "Cancel" : `Cancel event ${event.title}`}
                accessibilityLabel={`Cancel event ${event.title}`} style={styles.rowButton} disabled={cancelling}
                onPress={() => { setNotice(""); setCancelId(event.id); }} />
            </View>)}
        </View>))}
    </>}
  </>;
  return embedded ? <View style={styles.section} pointerEvents="box-none">{content}</View>
    : <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content}>{content}</ScrollView>;
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, padding: 24, gap: 12 },
  heading: { fontSize: 18, fontWeight: "bold" },
  centred: { textAlign: "center" },
  section: { gap: 12 },
  field: { gap: 4 },
  fieldLabel: { color: colors.secondaryText, fontSize: 11 },
  input: { borderWidth: 1, borderColor: colors.secondaryText, padding: 8, borderRadius: 4 },
  currencyInputRow: { flexDirection: "row", alignItems: "center", borderWidth: 1, borderColor: colors.secondaryText, borderRadius: 4, paddingLeft: 8, backgroundColor: colors.secondaryBackground },
  currencySymbol: { color: colors.secondaryText, marginRight: 6 },
  currencyInput: { flex: 1, borderWidth: 0, paddingLeft: 0, backgroundColor: "transparent" },
  dateRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 },
  dateGroup: { flexDirection: "row", alignItems: "center" },
  dateItem: { flexDirection: "row", alignItems: "flex-end" },
  dateLabel: { textAlign: "center" },
  dateSeparator: { marginHorizontal: 5.5, justifyContent: "center" },
  dateInput: { width: 44, minWidth: 0, paddingVertical: 8, paddingHorizontal: 0, textAlign: "center" },
  slotTimeRow: { flexDirection: "row", alignItems: "flex-end", gap: 12 },
  slotTermsRow: { flexDirection: "row", gap: 8 },
  slotValueField: { flex: 1, minWidth: 0 },
  buttonRow: { flexDirection: "row", gap: 8 },
  rowButton: { flex: 1 },
  card: { padding: 16, gap: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, borderRadius: 8 },
});

export { EventEditor, ManageEventsScreen };
