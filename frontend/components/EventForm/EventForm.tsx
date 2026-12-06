import { useRef, useState } from "react";

import {
  formatLondonEventTime,
  londonWallTime,
} from "../../../shared.functions";
import type {
  LiveEvent,
  LocalAccount,
} from "../../../shared.types";
import { EventSlotFields, readSlot } from "./EventSlotFields";

type EventFormProps = {
  promoter: LocalAccount;
  onSubmit: (
    event: Omit<
      LiveEvent,
      "id" | "status" | "promoterId"
    >,
  ) => void;
};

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
  onSubmit,
}: EventFormProps) {
  const [slots, setSlots] = useState([0]);
  const nextSlotId = useRef(1);
  const [timeError, setTimeError] = useState("");
  const [occurrences, setOccurrences] = useState<string[]>([]);
  const [occurrence, setOccurrence] = useState("");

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
      slots: slots.map((slotId) => readSlot(formData, slotId)),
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
      <input id="event-title" name="title" required />

      <label htmlFor="event-description">
        Description
      </label>
      <textarea
        id="event-description"
        name="description"
        required
      />

      <label htmlFor="event-starts-at">
        Date and time
      </label>
      <input
        id="event-starts-at"
        name="startsAt"
        type="datetime-local"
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
      <input id="event-location" name="location" required />

      <label htmlFor="event-ticket-price">
        Ticket price (£)
      </label>
      <input
        id="event-ticket-price"
        name="ticketPrice"
        type="number"
        min="0"
        step="0.01"
        required
      />

      <label htmlFor="event-capacity">Capacity</label>
      <input
        id="event-capacity"
        name="capacity"
        type="number"
        min="1"
        step="1"
        required
      />

      {slots.map((slotId, index) => <EventSlotFields key={slotId}
        slotId={slotId} number={index + 1} removable={slots.length > 1}
        onRemove={() => setSlots((current) => current.filter((id) => id !== slotId))} />)}
      <button type="button" onClick={() => {
        const id = nextSlotId.current++;
        setSlots((current) => [...current, id]);
      }}>Add performance slot</button>

      <button type="submit">Publish event</button>
    </form>
  );
}

export { EventForm };
