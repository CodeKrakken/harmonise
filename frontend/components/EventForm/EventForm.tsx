import { useRef, useState } from "react";

import {
  formatLondonEventTime,
  londonWallTime,
} from "../../../shared.functions";
import type {
  LiveEvent,
  LocalAccount,
  PerformanceSlot,
} from "../../../shared.types";
import { EventSlotFields, readSlot } from "./EventSlotFields";

type EventFormProps = {
  promoter: LocalAccount;
  initialEvent?: LiveEvent;
  submitLabel?: string;
  shared?: boolean;
  onSubmit: (
    event: Omit<
      LiveEvent,
      "id" | "status" | "promoterId"
    >,
  ) => void;
};

type FormSlot = {
  id: number;
  existing?: PerformanceSlot;
};

function londonDateTimeValue(value?: string): string | undefined {
  if (!value) {
    return undefined;
  }

  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(value));
  const values = Object.fromEntries(
    parts.map(({ type, value: part }) => [type, part]),
  );

  return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`;
}

function selectedLondonOccurrence(event?: LiveEvent): string {
  const input = londonDateTimeValue(event?.startsAt);
  if (!event || !input) {
    return "";
  }

  const result = londonWallTime(input);
  const normalizedInstant = new Date(event.startsAt).toISOString();
  return result.status === "ambiguous" &&
    result.instants.includes(normalizedInstant)
    ? normalizedInstant
    : "";
}

function readField(
  formData: FormData,
  name: string,
): string {
  return String(formData.get(name));
}

function toPence(value: string): number {
  return Math.round(Number(value) * 100);
}

function EventForm({
  promoter,
  initialEvent,
  submitLabel = "Publish event",
  shared = false,
  onSubmit,
}: EventFormProps) {
  const [slots, setSlots] = useState<FormSlot[]>(() =>
    initialEvent
      ? initialEvent.slots.map((slot, id) => ({ id, existing: slot }))
      : [{ id: 0 }],
  );
  const nextSlotId = useRef(slots.length);
  const [timeError, setTimeError] = useState("");
  const [occurrences, setOccurrences] = useState<string[]>([]);
  const [occurrence, setOccurrence] = useState(() =>
    selectedLondonOccurrence(initialEvent));

  function handleSubmit(
    event: React.FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    const formData = new FormData(event.currentTarget);
    const startTime = londonWallTime(
      readField(formData, "startsAt"),
    );

    if (startTime.status === "invalid") {
      setTimeError("Enter a valid event date and time.");
      return;
    }

    if (startTime.status === "skipped") {
      setTimeError(
        "This London time does not exist when the clocks go forward.",
      );
      return;
    }

    if (
      startTime.status === "ambiguous" &&
      !startTime.instants.includes(occurrence)
    ) {
      setOccurrences(startTime.instants);
      setTimeError(
        "This London time occurs twice. Choose an occurrence.",
      );
      return;
    }

    const startsAt = startTime.status === "unique"
      ? startTime.instant
      : occurrence;
    onSubmit({
      title: readField(formData, "title").trim(),
      description: readField(formData, "description").trim(),
      startsAt,
      location: readField(formData, "location").trim(),
      ticketPricePence: toPence(
        readField(formData, "ticketPrice"),
      ),
      capacity: Number(readField(formData, "capacity")),
      slots: slots.map(({ id, existing }) =>
        readSlot(formData, id, existing, shared)),
    });
  }

  return (
    <form
      className="event-form"
      onSubmit={handleSubmit}
    >
      <label htmlFor="event-promoter">
        Publishing as
      </label>
      <input
        id="event-promoter"
        value={promoter.username}
        readOnly
      />

      <label htmlFor="event-title">Event title</label>
      <input
        id="event-title"
        name="title"
        defaultValue={initialEvent?.title}
        required
      />

      <label htmlFor="event-description">
        Description
      </label>
      <textarea
        id="event-description"
        name="description"
        defaultValue={initialEvent?.description}
        required
      />

      <label htmlFor="event-starts-at">
        Date and time
      </label>
      <input
        id="event-starts-at"
        name="startsAt"
        type="datetime-local"
        defaultValue={londonDateTimeValue(initialEvent?.startsAt)}
        aria-invalid={Boolean(timeError)}
        aria-describedby={timeError
          ? "event-time-help event-time-error"
          : "event-time-help"}
        onChange={() => {
          setTimeError("");
          setOccurrences([]);
          setOccurrence("");
        }}
        required
      />
      <p id="event-time-help">
        Enter the event time in London.
      </p>
      {timeError && (
        <p id="event-time-error" role="alert">
          {timeError}
        </p>
      )}
      {occurrences.length > 0 && (
        <fieldset>
          <legend>Choose the London time</legend>
          {occurrences.map((instant, index) => (
            <label key={instant}>
              <input
                type="radio"
                name="occurrence"
                value={instant}
                checked={occurrence === instant}
                onChange={() => {
                  setOccurrence(instant);
                  setTimeError("");
                }}
              />
              {index === 0 ? "First" : "Second"} occurrence
              {" ("}
              {formatLondonEventTime(instant)}
              {")"}
            </label>
          ))}
        </fieldset>
      )}

      <label htmlFor="event-location">Location</label>
      <input
        id="event-location"
        name="location"
        defaultValue={initialEvent?.location}
        required
      />

      <label htmlFor="event-ticket-price">
        Ticket price (£)
      </label>
      <input
        id="event-ticket-price"
        name="ticketPrice"
        type="number"
        min="0"
        step="0.01"
        defaultValue={initialEvent
          ? (initialEvent.ticketPricePence / 100).toFixed(2)
          : undefined}
        required
      />

      <label htmlFor="event-capacity">Capacity</label>
      <input
        id="event-capacity"
        name="capacity"
        type="number"
        min="1"
        step="1"
        defaultValue={initialEvent?.capacity}
        required
      />

      {slots.map(({ id, existing }, index) => <EventSlotFields key={id}
        slotId={id} number={index + 1}
        removable={slots.length > 1 &&
          (!existing || existing.status === "available")}
        initialSlot={existing} shared={shared}
        onRemove={() => setSlots((current) =>
          current.filter((slot) => slot.id !== id))} />)}
      <button type="button" onClick={() => {
        const id = nextSlotId.current++;
        setSlots((current) => [...current, { id }]);
      }}>Add performance slot</button>

      <button type="submit">{submitLabel}</button>
    </form>
  );
}

export { EventForm };
