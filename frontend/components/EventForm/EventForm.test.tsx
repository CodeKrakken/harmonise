import {
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { EventForm } from "./EventForm";
import { readSlot } from "./EventSlotFields";
import type { LiveEvent, LocalAccount } from "../../../shared.types";

const promoter: LocalAccount = {
  id: "promoter-1",
  username: "North Star Sessions",
  email: "promoter@example.com",
  accountType: "promoter",
};

function fillEvent(startsAt: string) {
  const fields = [
    ["Event title", "Clock change show"],
    ["Description", "Live music"],
    ["Date and time", startsAt],
    ["Location", "London"],
    ["Ticket price (£)", "12"],
    ["Capacity", "100"],
    ["Slot title", "Opening act"],
    ["Genre", "Soul"],
    ["Slot start time", "19:30"],
    ["Slot duration (minutes)", "45"],
    ["Fixed fee (£)", "50"],
  ];
  for (const [label, value] of fields) {
    fireEvent.change(screen.getByLabelText(label), {
      target: { value },
    });
  }
}

describe("EventForm", () => {
  it("rejects an unrecognised financial arrangement instead of publishing terms", () => {
    const data = new FormData();
    data.set("slot-1-arrangement", "unknown");
    expect(() => readSlot(data, 1)).toThrow("Choose a valid financial arrangement.");
  });

  it("rejects a slot with no financial arrangement", () => {
    expect(() => readSlot(new FormData(), 1)).toThrow("Choose a valid financial arrangement.");
  });

  it("publishes multiple slots with their own financial arrangements", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<EventForm promoter={promoter} onSubmit={onSubmit} />);
    fillEvent("2027-07-14T19:00");
    await user.click(screen.getByRole("button", { name: "Add performance slot" }));
    const second = screen.getByRole("group", { name: "Performance slot 2" });
    await user.type(within(second).getByLabelText("Slot title"), "Headline");
    await user.type(within(second).getByLabelText("Genre"), "Jazz");
    fireEvent.change(within(second).getByLabelText("Slot start time"), { target: { value: "21:00" } });
    await user.type(within(second).getByLabelText("Slot duration (minutes)"), "60");
    await user.selectOptions(within(second).getByLabelText("Financial arrangement"), "door_split");
    await user.type(within(second).getByLabelText("Band door percentage (%)"), "60");
    await user.click(screen.getByRole("button", { name: "Publish event" }));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      slots: [
        expect.objectContaining({ title: "Opening act", financialTerms: { type: "fixed_fee", amountPence: 5000 } }),
        expect.objectContaining({ title: "Headline", genre: "Jazz", financialTerms: { type: "door_split", bandPercentage: 60 } }),
      ],
    }));
  });

  it("removes an added slot without changing the others", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<EventForm promoter={promoter} onSubmit={onSubmit} />);
    fillEvent("2027-07-14T19:00");
    await user.click(screen.getByRole("button", { name: "Add performance slot" }));
    await user.click(within(screen.getByRole("group", { name: "Performance slot 2" }))
      .getByRole("button", { name: "Remove performance slot 2" }));
    await user.click(screen.getByRole("button", { name: "Publish event" }));
    expect(onSubmit.mock.calls[0][0].slots).toHaveLength(1);
    expect(onSubmit.mock.calls[0][0].slots[0].title).toBe("Opening act");
  });

  it("submits summer times as London instants", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<EventForm promoter={promoter} onSubmit={onSubmit} />);
    fillEvent("2027-07-14T19:00");
    await user.click(screen.getByRole("button", { name: "Publish event" }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ startsAt: "2027-07-14T18:00:00.000Z" }),
    );
  });

  it("explains when a London time is skipped", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<EventForm promoter={promoter} onSubmit={onSubmit} />);
    fillEvent("2027-03-28T01:30");
    await user.click(screen.getByRole("button", { name: "Publish event" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This London time does not exist when the clocks go forward.",
    );
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("reports an invalid time if the form is submitted without one", () => {
    const onSubmit = vi.fn();
    const { container } = render(
      <EventForm promoter={promoter} onSubmit={onSubmit} />,
    );
    const form = container.querySelector("form");
    expect(form).not.toBeNull();
    fireEvent.submit(form!);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Enter a valid event date and time.",
    );
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it.each([
    ["First occurrence", "2027-10-31T00:30:00.000Z"],
    ["Second occurrence", "2027-10-31T01:30:00.000Z"],
  ])("lets the promoter choose the %s", async (label, instant) => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<EventForm promoter={promoter} onSubmit={onSubmit} />);
    fillEvent("2027-10-31T01:30");
    await user.click(screen.getByRole("button", { name: "Publish event" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This London time occurs twice.",
    );
    expect(onSubmit).not.toHaveBeenCalled();
    await user.click(screen.getByRole("radio", { name: new RegExp(label) }));
    await user.click(screen.getByRole("button", { name: "Publish event" }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ startsAt: instant }),
    );
  });

  it("clears a repeated-time choice if the date changes", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<EventForm promoter={promoter} onSubmit={onSubmit} />);
    fillEvent("2027-10-31T01:30");
    await user.click(screen.getByRole("button", { name: "Publish event" }));
    await user.click(screen.getByRole("radio", { name: /First occurrence/ }));
    fireEvent.change(screen.getByLabelText("Date and time"), {
      target: { value: "2028-10-29T01:30" },
    });
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Publish event" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This London time occurs twice.",
    );
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("submits event and slot details", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    const { unmount } = render(
      <EventForm
        promoter={promoter}
        onSubmit={onSubmit}
      />,
    );

    fireEvent.change(
      screen.getByLabelText("Event title"),
      { target: { value: "February Soul Session" } },
    );
    fireEvent.change(
      screen.getByLabelText("Description"),
      { target: { value: "Independent soul music." } },
    );
    fireEvent.change(
      screen.getByLabelText("Date and time"),
      { target: { value: "2027-02-14T19:00" } },
    );
    fireEvent.change(
      screen.getByLabelText("Location"),
      { target: { value: "Camden, London" } },
    );
    fireEvent.change(
      screen.getByLabelText("Ticket price (£)"),
      { target: { value: "12" } },
    );
    fireEvent.change(
      screen.getByLabelText("Capacity"),
      { target: { value: "100" } },
    );
    fireEvent.change(
      screen.getByLabelText("Slot title"),
      { target: { value: "Opening act" } },
    );
    fireEvent.change(
      screen.getByLabelText("Genre"),
      { target: { value: "Soul" } },
    );
    fireEvent.change(
      screen.getByLabelText("Slot start time"),
      { target: { value: "19:30" } },
    );
    fireEvent.change(
      screen.getByLabelText("Slot duration (minutes)"),
      { target: { value: "45" } },
    );
    fireEvent.change(
      screen.getByLabelText("Fixed fee (£)"),
      { target: { value: "50" } },
    );
    await user.click(
      screen.getByRole("button", {
        name: "Publish event",
      }),
    );

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "February Soul Session",
        startsAt: "2027-02-14T19:00:00.000Z",
        ticketPricePence: 1200,
        capacity: 100,
        slots: [
          expect.objectContaining({
            title: "Opening act",
            financialTerms: {
              type: "fixed_fee",
              amountPence: 5000,
            },
          }),
        ],
      }),
    );
    expect(onSubmit.mock.calls[0][0])
      .not.toHaveProperty("venueId");
    unmount();
  });

  it("prefills an event in London time and preserves existing slot identity and status", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const existing: LiveEvent = {
      id: "event-1",
      promoterId: promoter.id,
      title: "Existing show",
      description: "Independent music",
      startsAt: "2027-07-14T23:30:00.000Z",
      location: "Camden",
      ticketPricePence: 1200,
      capacity: 100,
      status: "open",
      slots: [{
        id: "slot-1",
        title: "Headline act",
        genre: "Soul",
        startTime: "19:30",
        durationMinutes: 45,
        financialTerms: { type: "fixed_fee", amountPence: 5000 },
        status: "filled",
      }, {
        id: "slot-2",
        title: "Opening act",
        genre: "Soul",
        startTime: "18:30",
        durationMinutes: 30,
        financialTerms: { type: "no_guarantee" },
        status: "available",
      }],
    };

    render(
      <EventForm
        promoter={promoter}
        initialEvent={existing}
        submitLabel="Save event"
        onSubmit={onSubmit}
      />,
    );

    expect(screen.getByLabelText("Date and time"))
      .toHaveValue("2027-07-15T00:30");
    expect(within(screen.getByRole("group", {
      name: "Performance slot 1",
    })).getByLabelText("Fixed fee (£)")).toHaveValue(50);
    expect(screen.queryByRole("button", {
      name: "Remove performance slot 1",
    })).not.toBeInTheDocument();
    expect(screen.getByRole("button", {
      name: "Remove performance slot 2",
    })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save event" }));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      title: "Existing show",
      startsAt: existing.startsAt,
      slots: [
        expect.objectContaining({ id: "slot-1", status: "filled" }),
        expect.objectContaining({ id: "slot-2", status: "available" }),
      ],
    }));
  });

  it("prefills fields for every existing financial arrangement", () => {
    const existing: LiveEvent = {
      id: "event-terms",
      promoterId: promoter.id,
      title: "Terms show",
      description: "Live music",
      startsAt: "2027-07-14T18:30:00.000Z",
      location: "London",
      ticketPricePence: 0,
      capacity: 100,
      status: "open",
      slots: [
        {
          id: "fixed",
          title: "Fixed",
          genre: "Soul",
          startTime: "18:00",
          durationMinutes: 30,
          financialTerms: { type: "fixed_fee", amountPence: 5000 },
          status: "available",
        },
        {
          id: "percentage",
          title: "Percentage",
          genre: "Soul",
          startTime: "18:30",
          durationMinutes: 30,
          financialTerms: {
            type: "percentage_ticket_revenue",
            percentage: 25,
          },
          status: "available",
        },
        {
          id: "door",
          title: "Door split",
          genre: "Soul",
          startTime: "19:00",
          durationMinutes: 30,
          financialTerms: { type: "door_split", bandPercentage: 60 },
          status: "available",
        },
        {
          id: "guaranteed",
          title: "Guaranteed",
          genre: "Soul",
          startTime: "19:30",
          durationMinutes: 30,
          financialTerms: {
            type: "guaranteed_minimum_plus_percentage",
            minimumPence: 2000,
            percentage: 10,
          },
          status: "available",
        },
        {
          id: "none",
          title: "No guarantee",
          genre: "Soul",
          startTime: "20:00",
          durationMinutes: 30,
          financialTerms: { type: "no_guarantee" },
          status: "available",
        },
      ],
    };

    render(<EventForm promoter={promoter} initialEvent={existing} onSubmit={vi.fn()} />);

    expect(within(screen.getByRole("group", { name: "Performance slot 1" }))
      .getByLabelText("Fixed fee (£)")).toHaveValue(50);
    expect(within(screen.getByRole("group", { name: "Performance slot 2" }))
      .getByLabelText("Revenue percentage (%)")).toHaveValue(25);
    expect(within(screen.getByRole("group", { name: "Performance slot 3" }))
      .getByLabelText("Band door percentage (%)")).toHaveValue(60);
    const guaranteedSlot = within(screen.getByRole("group", {
      name: "Performance slot 4",
    }));
    expect(guaranteedSlot.getByLabelText("Guaranteed minimum (£)"))
      .toHaveValue(20);
    expect(guaranteedSlot.getByLabelText("Revenue percentage (%)"))
      .toHaveValue(10);
    expect(screen.getByText("No minimum payment is guaranteed."))
      .toBeInTheDocument();
  });

  it("keeps the existing instant for an ambiguous London wall time", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const existing: LiveEvent = {
      id: "event-2",
      promoterId: promoter.id,
      title: "Autumn show",
      description: "Live music",
      startsAt: "2027-10-31T01:30:00+00:00",
      location: "London",
      ticketPricePence: 0,
      capacity: 100,
      status: "open",
      slots: [],
    };

    render(
      <EventForm
        promoter={promoter}
        initialEvent={existing}
        submitLabel="Save event"
        onSubmit={onSubmit}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Save event" }));

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      startsAt: new Date(existing.startsAt).toISOString(),
      slots: [],
    }));
  });

  it("shows terms for the selected arrangement", async () => {
    const user = userEvent.setup();

    render(
      <EventForm
        promoter={promoter}
        onSubmit={vi.fn()}
      />,
    );

    await user.selectOptions(
      screen.getByLabelText("Financial arrangement"),
      "guaranteed_minimum_plus_percentage",
    );

    expect(screen.getByLabelText("Guaranteed minimum (£)"))
      .toBeInTheDocument();
    expect(screen.getByLabelText("Revenue percentage (%)"))
      .toBeInTheDocument();
  });

  it("submits every supported financial arrangement", () => {
    const arrangements = [
      {
        type: "percentage_ticket_revenue",
        field: "Revenue percentage (%)",
        value: "30",
      },
      {
        type: "door_split",
        field: "Band door percentage (%)",
        value: "60",
      },
      {
        type: "guaranteed_minimum_plus_percentage",
        field: "Guaranteed minimum (£)",
        value: "30",
      },
      {
        type: "no_guarantee",
        field: "",
        value: "",
      },
    ];

    for (const arrangement of arrangements) {
      const onSubmit = vi.fn();

      const { unmount } = render(
        <EventForm
          promoter={promoter}
          onSubmit={onSubmit}
        />,
      );

      fireEvent.change(
        screen.getByLabelText("Event title"),
        { target: { value: "Test event" } },
      );
      fireEvent.change(
        screen.getByLabelText("Description"),
        { target: { value: "A test event." } },
      );
      fireEvent.change(
        screen.getByLabelText("Date and time"),
        { target: { value: "2027-02-14T19:00" } },
      );
      fireEvent.change(
        screen.getByLabelText("Location"),
        { target: { value: "Camden" } },
      );
      fireEvent.change(
        screen.getByLabelText("Ticket price (£)"),
        { target: { value: "12" } },
      );
      fireEvent.change(
        screen.getByLabelText("Capacity"),
        { target: { value: "100" } },
      );
      fireEvent.change(
        screen.getByLabelText("Slot title"),
        { target: { value: "Opening act" } },
      );
      fireEvent.change(
        screen.getByLabelText("Genre"),
        { target: { value: "Soul" } },
      );
      fireEvent.change(
        screen.getByLabelText("Slot start time"),
        { target: { value: "19:30" } },
      );
      fireEvent.change(
        screen.getByLabelText(
          "Slot duration (minutes)",
        ),
        { target: { value: "45" } },
      );
      fireEvent.change(
        screen.getByLabelText(
          "Financial arrangement",
        ),
        { target: { value: arrangement.type } },
      );

      if (arrangement.field) {
        fireEvent.change(
          screen.getByLabelText(arrangement.field),
          { target: { value: arrangement.value } },
        );
      }

      if (
        arrangement.type ===
        "guaranteed_minimum_plus_percentage"
      ) {
        fireEvent.change(
          screen.getByLabelText(
            "Revenue percentage (%)",
          ),
          { target: { value: "40" } },
        );
      }

      fireEvent.click(
        screen.getByRole("button", {
          name: "Publish event",
        }),
      );

      expect(onSubmit).toHaveBeenCalledOnce();
      unmount();
    }
  });
});
