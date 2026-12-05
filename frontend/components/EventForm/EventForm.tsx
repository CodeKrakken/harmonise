import { useState } from "react";

import {
  formatLondonEventTime,
  londonWallTime,
} from "../../../shared.functions";
import type {
  FinancialTerms,
  LiveEvent,
  LocalAccount,
} from "../../../shared.types";

type EventFormProps = {
  promoter: LocalAccount;
  onSubmit: (
    event: Omit<
      LiveEvent,
      "id" | "status" | "promoterId"
    >,
  ) => void;
};

type ArrangementType = FinancialTerms["type"];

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
  const [arrangement, setArrangement] =
    useState<ArrangementType>("fixed_fee");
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
    const financialTerms: FinancialTerms =
      arrangement === "fixed_fee"
        ? {
            type: "fixed_fee",
            amountPence: toPence(
              readField(formData, "fixedFee"),
            ),
          }
        : arrangement === "percentage_ticket_revenue"
          ? {
              type: "percentage_ticket_revenue",
              percentage: Number(
                readField(formData, "revenuePercentage"),
              ),
            }
          : arrangement === "door_split"
            ? {
                type: "door_split",
                bandPercentage: Number(
                  readField(formData, "bandPercentage"),
                ),
              }
            : arrangement ===
                "guaranteed_minimum_plus_percentage"
              ? {
                  type:
                    "guaranteed_minimum_plus_percentage",
                  minimumPence: toPence(
                    readField(formData, "minimum"),
                  ),
                  percentage: Number(
                    readField(
                      formData,
                      "revenuePercentage",
                    ),
                  ),
                }
              : { type: "no_guarantee" };

    onSubmit({
      title: readField(formData, "title").trim(),
      description: readField(formData, "description").trim(),
      startsAt,
      location: readField(formData, "location").trim(),
      ticketPricePence: toPence(
        readField(formData, "ticketPrice"),
      ),
      capacity: Number(readField(formData, "capacity")),
      slots: [{
        id: crypto.randomUUID(),
        title: readField(formData, "slotTitle").trim(),
        genre: readField(formData, "genre").trim(),
        startTime: readField(formData, "slotStartTime"),
        durationMinutes: Number(
          readField(formData, "durationMinutes"),
        ),
        financialTerms,
        status: "available",
      }],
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

      <fieldset>
        <legend>Performance slot</legend>
        <label htmlFor="event-slot-title">
          Slot title
        </label>
        <input
          id="event-slot-title"
          name="slotTitle"
          required
        />

        <label htmlFor="event-genre">Genre</label>
        <input id="event-genre" name="genre" required />

        <label htmlFor="event-slot-time">
          Slot start time
        </label>
        <input
          id="event-slot-time"
          name="slotStartTime"
          type="time"
          required
        />

        <label htmlFor="event-slot-duration">
          Slot duration (minutes)
        </label>
        <input
          id="event-slot-duration"
          name="durationMinutes"
          type="number"
          min="1"
          step="1"
          required
        />
      </fieldset>

      <label htmlFor="event-arrangement">
        Financial arrangement
      </label>
      <select
        id="event-arrangement"
        value={arrangement}
        onChange={(change) =>
          setArrangement(
            change.target.value as ArrangementType,
          )
        }
      >
        <option value="fixed_fee">Fixed fee</option>
        <option value="percentage_ticket_revenue">
          Percentage of ticket revenue
        </option>
        <option value="door_split">Door split</option>
        <option value="guaranteed_minimum_plus_percentage">
          Guarantee plus percentage
        </option>
        <option value="no_guarantee">No guarantee</option>
      </select>

      {arrangement === "fixed_fee" && (
        <>
          <label htmlFor="event-fixed-fee">
            Fixed fee (£)
          </label>
          <input
            id="event-fixed-fee"
            name="fixedFee"
            type="number"
            min="0"
            step="0.01"
            required
          />
        </>
      )}

      {arrangement === "percentage_ticket_revenue" && (
        <>
          <label htmlFor="event-revenue-percentage">
            Revenue percentage (%)
          </label>
          <input
            id="event-revenue-percentage"
            name="revenuePercentage"
            type="number"
            min="0"
            max="100"
            step="0.1"
            required
          />
        </>
      )}

      {arrangement === "door_split" && (
        <>
          <label htmlFor="event-band-percentage">
            Band door percentage (%)
          </label>
          <input
            id="event-band-percentage"
            name="bandPercentage"
            type="number"
            min="0"
            max="100"
            step="0.1"
            required
          />
        </>
      )}

      {arrangement ===
        "guaranteed_minimum_plus_percentage" && (
        <>
          <label htmlFor="event-minimum">
            Guaranteed minimum (£)
          </label>
          <input
            id="event-minimum"
            name="minimum"
            type="number"
            min="0"
            step="0.01"
            required
          />

          <label htmlFor="event-guarantee-percentage">
            Revenue percentage (%)
          </label>
          <input
            id="event-guarantee-percentage"
            name="revenuePercentage"
            type="number"
            min="0"
            max="100"
            step="0.1"
            required
          />
        </>
      )}

      {arrangement === "no_guarantee" && (
        <p>No minimum payment is guaranteed.</p>
      )}

      <button type="submit">Publish event</button>
    </form>
  );
}

export { EventForm };
