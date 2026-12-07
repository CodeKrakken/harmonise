import { useState } from "react";
import type { FormEvent } from "react";

import type { LiveEvent, TicketOrder, TicketType } from "../../../shared.types";

type TicketReservationDetails = {
  attendeeName: string;
  attendeeEmail: string;
  quantity: number;
  ticketTypeId?: string;
};

type TicketOrderFormProps = {
  event: LiveEvent;
  reservedQuantity: number;
  ticketTypes?: TicketType[];
  orders?: TicketOrder[];
  onReserve: (details: TicketReservationDetails) => void;
};

function TicketOrderForm({
  event,
  reservedQuantity,
  ticketTypes = [],
  orders = [],
  onReserve,
}: TicketOrderFormProps) {
  const [selectedId, setSelectedId] = useState("");
  const selected = ticketTypes.find((type) => type.id === selectedId);
  const selectedMissing = selectedId !== "" && !selected;
  const typeReserved = selected ? orders.filter((order) =>
    order.eventId === event.id && order.ticketTypeId === selected.id,
  ).reduce((total, order) => total + order.quantity, 0) : 0;
  const remaining = Math.max(0, Math.min(event.capacity - reservedQuantity,
    selected ? selected.quantity - typeReserved : event.capacity));
  const open = event.status === "open" && Date.parse(event.startsAt) > Date.now();

  function submitReservation(
    submission: FormEvent<HTMLFormElement>,
  ) {
    submission.preventDefault();
    if (!open || remaining === 0 || selectedMissing) return;
    const formData = new FormData(submission.currentTarget);

    onReserve({
      attendeeName: String(formData.get("attendeeName") ?? ""),
      attendeeEmail: String(formData.get("attendeeEmail") ?? ""),
      quantity: Number(formData.get("quantity")),
      ...(selected ? { ticketTypeId: selected.id } : {}),
    });
  }

  return (
    <section
      className="ticket-order"
      aria-label={`Tickets for ${event.title}`}
    >
      <h4>Tickets</h4>
      <p>
        £{((selected?.pricePence ?? event.ticketPricePence) / 100).toFixed(2)} each ·{" "}
        {remaining} remaining
      </p>
      <p>Maximum four tickets per email per event.</p>
      {selectedMissing && <p role="alert">The selected ticket type is unavailable. Choose another type.</p>}
      {!open && <p>Reservations closed</p>}
      {open && remaining === 0 && <p>Sold out</p>}
      {!open || (remaining === 0 && ticketTypes.length === 0 && !selectedMissing) ? (
        null
      ) : (
        <form
          aria-label={`Reserve tickets for ${event.title}`}
          onSubmit={submitReservation}
        >
          {(ticketTypes.length > 0 || selectedMissing) && <>
            <label htmlFor={`ticket-type-${event.id}`}>Ticket type</label>
            <select id={`ticket-type-${event.id}`} value={selectedId} onChange={(change) => setSelectedId(change.target.value)}>
              <option value="">General admission</option>
              {selectedMissing && <option value={selectedId} disabled>Unavailable ticket type</option>}
              {ticketTypes.map((type) => <option key={type.id} value={type.id}>
                {type.name}{type.description ? ` - ${type.description}` : ""}
              </option>)}
            </select>
          </>}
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
            max={Math.max(1, Math.min(4, remaining))}
            step="1"
            defaultValue="1"
            required
          />
          <button type="submit" disabled={remaining === 0 || selectedMissing}>Reserve tickets</button>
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
