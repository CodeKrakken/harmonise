import {
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { EventForm } from "./EventForm";
import { sampleProfiles } from "../../../shared.data";
import type { LocalAccount } from "../../../shared.types";

const promoter: LocalAccount = {
  id: "promoter-1",
  name: "North Star Sessions",
  email: "promoter@example.com",
  accountType: "promoter",
};

describe("EventForm", () => {
  it("submits event and slot details", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    const { unmount } = render(
      <EventForm
        promoter={promoter}
        venues={sampleProfiles.filter(
          (profile) => profile.accountType === "venue",
        )}
        onSubmit={onSubmit}
      />,
    );

    await user.selectOptions(
      screen.getByLabelText("Venue"),
      "venue-lantern-room",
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
        venueId: "venue-lantern-room",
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
    unmount();
  });

  it("shows terms for the selected arrangement", async () => {
    const user = userEvent.setup();

    render(
      <EventForm
        promoter={promoter}
        venues={sampleProfiles.filter(
          (profile) => profile.accountType === "venue",
        )}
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
          venues={sampleProfiles.filter(
            (profile) =>
              profile.accountType === "venue",
          )}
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
