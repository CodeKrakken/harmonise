import type { FormEvent } from "react";

import type { LiveEvent } from "../../../shared.types";

type TicketReservationDetails = {
  attendeeName: string;
  attendeeEmail: string;
  quantity: number;
};

type TicketOrderFormProps = {
  event: LiveEvent;
  reservedQuantity: number;
  onReserve: (details: TicketReservationDetails) => void;
};

function TicketOrderForm({
  event,
  reservedQuantity,
  onReserve,
}: TicketOrderFormProps) {
  const remaining = Math.max(
    0,
    event.capacity - reservedQuantity,
  );

  function submitReservation(
    submission: FormEvent<HTMLFormElement>,
  ) {
    submission.preventDefault();
    const formData = new FormData(submission.currentTarget);

    onReserve({
      attendeeName: String(formData.get("attendeeName") ?? ""),
      attendeeEmail: String(formData.get("attendeeEmail") ?? ""),
      quantity: Number(formData.get("quantity")),
    });
  }

  return (
    <section
      className="ticket-order"
      aria-label={`Tickets for ${event.title}`}
    >
      <h4>Tickets</h4>
      <p>
        £{(event.ticketPricePence / 100).toFixed(2)} each ·{" "}
        {remaining} remaining
      </p>
      <p>Maximum four tickets per email per event.</p>
      {remaining === 0 ? (
        <p>Sold out</p>
      ) : (
        <form
          aria-label={`Reserve tickets for ${event.title}`}
          onSubmit={submitReservation}
        >
          <label htmlFor={`ticket-name-${event.id}`}>
            Name
          </label>
          <input
            id={`ticket-name-${event.id}`}
            name="attendeeName"
            autoComplete="name"
            required
          />
          <label htmlFor={`ticket-email-${event.id}`}>
            Email
          </label>
          <input
            id={`ticket-email-${event.id}`}
            name="attendeeEmail"
            type="email"
            autoComplete="email"
            required
          />
          <label htmlFor={`ticket-quantity-${event.id}`}>
            Number of tickets
          </label>
          <input
            id={`ticket-quantity-${event.id}`}
            name="quantity"
            type="number"
            min="1"
            max={Math.min(4, remaining)}
            step="1"
            defaultValue="1"
            required
          />
          <button type="submit">Reserve tickets</button>
          <p>
            No payment is collected. Reservations are saved in
            this browser.
          </p>
        </form>
      )}
    </section>
  );
}

export { TicketOrderForm };
