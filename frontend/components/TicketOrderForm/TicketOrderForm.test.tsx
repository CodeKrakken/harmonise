import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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

  it("does not offer reservations after an event starts", () => {
    render(<TicketOrderForm event={{ ...event, startsAt: "2000-01-01T00:00:00Z" }}
      reservedQuantity={0} onReserve={vi.fn()} />);
    expect(screen.getByText("Reservations closed")).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Reserve tickets for North Star Sessions" })).not.toBeInTheDocument();
  });

  it("allows choosing general admission when a selected type disappears", async () => {
    const user = userEvent.setup();
    const onReserve = vi.fn();
    const type = { id: "early", eventId: event.id, name: "Early", description: "Advance entry",
      pricePence: 700, quantity: 1 };
    const page = render(<TicketOrderForm event={event} reservedQuantity={0} ticketTypes={[type]} onReserve={onReserve} />);
    expect(screen.getByRole("option", { name: "Early - Advance entry" })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Ticket type"), "early");
    page.rerender(<TicketOrderForm event={event} reservedQuantity={0} ticketTypes={[]} onReserve={onReserve} />);
    expect(screen.getByRole("alert")).toHaveTextContent("selected ticket type is unavailable");
    expect(screen.getByRole("button", { name: "Reserve tickets" })).toBeDisabled();
    fireEvent.submit(screen.getByRole("form", { name: "Reserve tickets for North Star Sessions" }));
    expect(onReserve).not.toHaveBeenCalled();
    await user.selectOptions(screen.getByLabelText("Ticket type"), "");
    expect(screen.getByRole("button", { name: "Reserve tickets" })).toBeEnabled();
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
