import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { LiveEvent } from "../../../shared.types";
import { TicketOrderForm } from "./TicketOrderForm";

const event: LiveEvent = {
  id: "event-1",
  promoterId: "promoter-1",
  title: "North Star Sessions",
  description: "Independent live music.",
  startsAt: "2027-02-14T19:00:00.000Z",
  location: "Camden, London",
  ticketPricePence: 1200,
  capacity: 2,
  status: "open",
  slots: [],
};

describe("TicketOrderForm", () => {
  it("explains and limits reservations to four tickets", () => {
    render(<TicketOrderForm event={{ ...event, capacity: 20 }} reservedQuantity={0} onReserve={vi.fn()} />);
    expect(screen.getByLabelText("Number of tickets")).toHaveAttribute("max", "4");
    expect(screen.getByText(/four tickets per email per event/i)).toBeInTheDocument();
  });

  it("submits a guest reservation with the selected quantity", () => {
    const onReserve = vi.fn();

    render(
      <TicketOrderForm
        event={event}
        reservedQuantity={0}
        onReserve={onReserve}
      />,
    );

    const form = screen.getByRole("form", {
      name: "Reserve tickets for North Star Sessions",
    });
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Alex Guest" },
    });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "alex@example.com" },
    });
    fireEvent.change(
      screen.getByLabelText("Number of tickets"),
      { target: { value: "2" } },
    );
    fireEvent.submit(form);

    expect(onReserve).toHaveBeenCalledWith({
      attendeeName: "Alex Guest",
      attendeeEmail: "alex@example.com",
      quantity: 2,
    });
    expect(screen.getByText(
      "No payment is collected. Reservations are saved in this browser.",
    )).toBeInTheDocument();
  });

  it("shows a sold-out state when no tickets remain", () => {
    render(
      <TicketOrderForm
        event={event}
        reservedQuantity={2}
        onReserve={vi.fn()}
      />,
    );

    expect(screen.getByText("Sold out"))
      .toBeInTheDocument();
    expect(screen.queryByRole("form", {
      name: "Reserve tickets for North Star Sessions",
    })).not.toBeInTheDocument();
  });

  it("uses empty guest details if a field is omitted from form data", () => {
    const onReserve = vi.fn();

    render(
      <TicketOrderForm
        event={event}
        reservedQuantity={0}
        onReserve={onReserve}
      />,
    );

    const form = screen.getByRole("form", {
      name: "Reserve tickets for North Star Sessions",
    });
    screen.getByLabelText("Name").setAttribute("disabled", "");
    screen.getByLabelText("Email").setAttribute("disabled", "");
    fireEvent.submit(form);

    expect(onReserve).toHaveBeenCalledWith({
      attendeeName: "",
      attendeeEmail: "",
      quantity: 1,
    });
  });
});
