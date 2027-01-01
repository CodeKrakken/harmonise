import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { createBasicProfile, createProfileStore } from "../../../backend/components/profileStore/profileStore";
import { createEventStore } from "../../../backend/components/eventStore/eventStore";
import { createTicketOrderStore } from "../../../backend/components/ticketOrderStore/ticketOrderStore";
import { createVenueBookingStore } from "../../../backend/components/venueBookingStore/venueBookingStore";
import { EventsPage } from "./EventsPage";
import type {
  FinancialTerms,
  LocalAccount,
  LiveEvent,
} from "../../../shared.types";

const terms: FinancialTerms[] = [
  { type: "fixed_fee", amountPence: 5000 },
  {
    type: "percentage_ticket_revenue",
    percentage: 30,
    basis: "gross",
  },
  { type: "door_split", bandPercentage: 60 },
  {
    type: "guaranteed_minimum_plus_percentage",
    minimumPence: 3000,
    percentage: 40,
    basis: "gross",
  },
  { type: "no_guarantee" },
];

const event: LiveEvent = {
  id: "event-1",
  promoterId: "promoter-north-star",
  title: "North Star Sessions",
  description: "Independent live music.",
  startsAt: "2027-02-14T19:00:00.000Z",
  location: "Camden, London",
  venueId: "venue-lantern-room",
  ticketPricePence: 1200,
  capacity: 100,
  status: "open",
  slots: terms.map((financialTerms, index) => ({
    id: `slot-${index}`,
    startTime: `19:${30 + index}`,
    durationMinutes: 45,
    financialTerms,
    status: "available",
  })),
};

const promoterAccount: LocalAccount = {
  id: "account-promoter",
  username: "North Star",
  email: "northstar@example.com",
  accountType: "promoter",
};

const bandAccount: LocalAccount = {
  id: "account-band",
  username: "The Night Owls",
  email: "band@example.com",
  accountType: "band",
};

const secondBandAccount: LocalAccount = {
  id: "account-band-2",
  username: "Second Band",
  email: "secondband@example.com",
  accountType: "band",
};

const venueAccount: LocalAccount = {
  id: "account-venue",
  username: "The Lantern Room",
  email: "venue@example.com",
  accountType: "venue",
};

const promoterEvent: LiveEvent = {
  ...event,
  promoterId: promoterAccount.id,
};

const pastStartAt = new Date(
  Date.now() - 86_400_000,
).toISOString();

function applicationFor(
  applicant: LocalAccount,
  id: string,
  status: "pending" | "invited" = "pending",
) {
  return {
    id,
    eventId: promoterEvent.id,
    bandId: applicant.id,
    bandName: applicant.username,
    message: "We would love to play.",
    status,
    createdAt: "2027-01-01T12:00:00.000Z",
    ...(status === "invited"
      ? { invitedAt: "2027-01-02T12:00:00.000Z",
        invitation: { id, eventId: promoterEvent.id, slotId: promoterEvent.slots[0].id,
          offeredTerms: promoterEvent.slots[0].financialTerms } }
      : {}),
  };
}

async function fillInvitation(user: ReturnType<typeof userEvent.setup>, bandName: string) {
  const form = within(screen.getByRole("form", { name: `Invitation for ${bandName}` }));
  await user.selectOptions(form.getByLabelText("Slot"), promoterEvent.slots[0].id);
  await user.type(form.getByLabelText("Fee (£)"), "50");
}

function acceptedApplicationFor(
  applicant: LocalAccount,
  event: LiveEvent,
  id: string,
) {
  const slot = event.slots[0];
  const createdAt = "2026-01-01T12:00:00.000Z";

  return {
    id,
    eventId: event.id,
    invitation: { id, eventId: event.id, slotId: slot.id, offeredTerms: slot.financialTerms },
    bandId: applicant.id,
    bandName: applicant.username,
    message: "",
    status: "accepted" as const,
    createdAt,
    invitedAt: createdAt,
    respondedAt: createdAt,
    booking: {
      id: `booking-${id}`,
      applicationId: id,
      eventId: event.id,
      eventTitle: event.title,
      slotId: slot.id,
      promoterId: event.promoterId,
      bandId: applicant.id,
      bandName: applicant.username,
      ...(event.venueId
        ? { venueId: event.venueId }
        : {}),
      startsAt: event.startsAt,
      financialTerms: slot.financialTerms,
      status: "confirmed",
      confirmedAt: createdAt,
    },
  };
}

function confirmVenueBookingFor(event: LiveEvent): void {
  const eventStore = createEventStore(localStorage);
  eventStore.save({
    ...event,
    venueId: undefined,
    status: "open",
  });
  const venueStore = createVenueBookingStore(localStorage);
  const request = venueStore.request({
    eventId: event.id,
    promoter: promoterAccount,
    venueId: venueAccount.id,
  });
  venueStore.respond({
    requestId: request.id,
    venue: venueAccount,
    decision: "accept",
  });
  eventStore.save({
    ...event,
    venueId: venueAccount.id,
  });
}

function fillNewEventForm(): void {
  fireEvent.change(
    screen.getByLabelText("Event title"),
    { target: { value: "New night" } },
  );
  fireEvent.change(
    screen.getByLabelText("Description"),
    { target: { value: "An independent event." } },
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
}

describe("EventsPage", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("displays event times in London including the time zone", () => {
    createEventStore(localStorage).save({
      ...event,
      startsAt: "2027-07-14T23:30:00.000Z",
    });
    render(<EventsPage />);
    expect(screen.getByText(/15\/07\/2027, 0?0:30:00 BST/))
      .toBeInTheDocument();
  });

  it("uses London time for venue requests and confirmed bookings", () => {
    const late = {
      ...promoterEvent,
      venueId: venueAccount.id,
      startsAt: "2027-07-14T23:30:00.000Z",
    };
    confirmVenueBookingFor(late);
    localStorage.setItem(
      "live-music-applications",
      JSON.stringify([acceptedApplicationFor(bandAccount, late, "late")]),
    );
    render(<EventsPage currentAccount={venueAccount} />);
    for (const name of ["Venue booking requests", "Confirmed bookings"]) {
      expect(screen.getByRole("region", { name }))
        .toHaveTextContent(/15\/07\/2027, 0?0:30:00 BST/);
    }
  });

  it("shows an empty state and opens the event form", async () => {
    const user = userEvent.setup();

    render(
      <EventsPage currentAccount={promoterAccount} />,
    );

    expect(
      screen.getByText("No events published yet."),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", {
        name: "Create event",
      }),
    );

    expect(
      screen.getByRole("heading", {
        name: "Publish an event",
      }),
    ).toBeInTheDocument();
  });

  it("lets a guest reserve tickets without processing payment", async () => {
    const user = userEvent.setup();
    localStorage.setItem(
      "live-music-events",
      JSON.stringify([promoterEvent]),
    );

    render(<EventsPage />);

    const checkout = screen.getByRole("form", {
      name: "Reserve tickets for North Star Sessions",
    });
    await user.type(
      within(checkout).getByLabelText("Name"),
      "Guest Attendee",
    );
    await user.type(
      within(checkout).getByLabelText("Email"),
      "guest@example.com",
    );
    await user.click(
      within(checkout).getByRole("button", {
        name: "Reserve tickets",
      }),
    );

    expect(screen.getByRole("status"))
      .toHaveTextContent(
        "1 ticket reserved for North Star Sessions. No payment was collected.",
      );
    expect(screen.getByText(/Reservation total: £12\.00/))
      .toBeInTheDocument();
    expect(screen.getByText(/99 remaining/))
      .toBeInTheDocument();
    expect(
      createTicketOrderStore(localStorage)
        .getReservedQuantity(promoterEvent.id),
    ).toBe(1);

    await user.clear(
      within(checkout).getByLabelText("Number of tickets"),
    );
    await user.type(
      within(checkout).getByLabelText("Number of tickets"),
      "2",
    );
    await user.click(
      within(checkout).getByRole("button", {
        name: "Reserve tickets",
      }),
    );

    expect(screen.getByRole("status"))
      .toHaveTextContent(
        "2 tickets reserved for North Star Sessions.",
      );
    expect(screen.getByText(/97 remaining/))
      .toBeInTheDocument();
    expect(
      createTicketOrderStore(localStorage)
        .getReservedQuantity(promoterEvent.id),
    ).toBe(3);
  });

  it("lets a promoter add a ticket type and a guest reserve it alongside general admission", async () => {
    const user = userEvent.setup();
    localStorage.setItem("live-music-events", JSON.stringify([promoterEvent]));
    const page = render(<EventsPage currentAccount={promoterAccount} />);
    const creation = screen.getByRole("form", { name: "Create ticket type for North Star Sessions" });
    await user.type(within(creation).getByLabelText("Ticket name"), "Early bird");
    await user.type(within(creation).getByLabelText("Ticket description"), "Advance entry");
    await user.type(within(creation).getByLabelText("Price (£)"), "7");
    await user.type(within(creation).getByLabelText("Quantity available"), "2");
    await user.click(within(creation).getByRole("button", { name: "Create ticket type" }));
    expect(screen.getByRole("status")).toHaveTextContent("Ticket type created.");
    expect(screen.getByRole("region", { name: "Ticket reservations" }))
      .toHaveTextContent("Early bird · £7.00 · 2 remaining");
    expect(screen.getByRole("region", { name: "Ticket reservations" }))
      .toHaveTextContent("Advance entry");
    page.rerender(<EventsPage />);
    const checkout = screen.getByRole("form", { name: "Reserve tickets for North Star Sessions" });
    const select = within(checkout).getByLabelText("Ticket type");
    expect(within(select).getByRole("option", { name: /General admission/ })).toBeInTheDocument();
    await user.selectOptions(select, within(select).getByRole("option", { name: /Early bird/ }));
    expect(screen.getByText(/£7\.00 each · 2 remaining/)).toBeInTheDocument();
    await user.type(within(checkout).getByLabelText("Name"), "Guest");
    await user.type(within(checkout).getByLabelText("Email"), "guest@example.test");
    await user.clear(within(checkout).getByLabelText("Number of tickets"));
    await user.type(within(checkout).getByLabelText("Number of tickets"), "2");
    await user.click(within(checkout).getByRole("button", { name: "Reserve tickets" }));
    expect(screen.getByRole("status")).toHaveTextContent("Reservation total: £14.00");
    expect(createTicketOrderStore(localStorage).getAll()[0]).toMatchObject({
      ticketTypeName: "Early bird", quantity: 2, totalPence: 1400,
    });
    expect(screen.getByText("Sold out")).toBeInTheDocument();
    await user.selectOptions(select, "");
    expect(screen.getByText(/£12\.00 each · 98 remaining/)).toBeInTheDocument();
    page.rerender(<EventsPage currentAccount={promoterAccount} />);
    const reservations = screen.getByRole("region", { name: "Ticket reservations" });
    expect(reservations).toHaveTextContent("Early bird · £7.00 · 0 remaining");
    expect(reservations).toHaveTextContent("Early bird · 2 tickets · £14.00");
  });

  it("uses an empty description when the optional field is omitted", async () => {
    const user = userEvent.setup();
    localStorage.setItem("live-music-events", JSON.stringify([promoterEvent]));
    render(<EventsPage currentAccount={promoterAccount} />);
    const form = screen.getByRole("form", { name: "Create ticket type for North Star Sessions" });
    within(form).getByLabelText("Ticket description").setAttribute("disabled", "");
    await user.type(within(form).getByLabelText("Ticket name"), "General");
    await user.type(within(form).getByLabelText("Price (£)"), "10");
    await user.type(within(form).getByLabelText("Quantity available"), "2");
    await user.click(within(form).getByRole("button", { name: "Create ticket type" }));
    expect(createTicketOrderStore(localStorage).getTypesForEvent(promoterEvent.id)[0]?.description).toBe("");
  });

  it.each([new Error("Storage unavailable."), "offline"])("reports a failed ticket type write (%s)", async (failure) => {
    const user = userEvent.setup();
    localStorage.setItem("live-music-events", JSON.stringify([promoterEvent]));
    render(<EventsPage currentAccount={promoterAccount} />);
    const creation = screen.getByRole("form", { name: "Create ticket type for North Star Sessions" });
    await user.type(within(creation).getByLabelText("Ticket name"), "Early");
    await user.type(within(creation).getByLabelText("Price (£)"), "7");
    await user.type(within(creation).getByLabelText("Quantity available"), "2");
    const storage = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw failure; });
    try {
      await user.click(within(creation).getByRole("button", { name: "Create ticket type" }));
      expect(screen.getByRole("status")).toHaveTextContent(
        failure instanceof Error ? "Storage unavailable." : "Ticket type could not be created.",
      );
      expect(within(creation).getByLabelText("Ticket name")).toHaveValue("Early");
    } finally {
      storage.mockRestore();
    }
  });

  it("rejects a ticket type when its name is missing from submitted form data", async () => {
    const user = userEvent.setup();
    localStorage.setItem("live-music-events", JSON.stringify([promoterEvent]));
    render(<EventsPage currentAccount={promoterAccount} />);
    const form = screen.getByRole("form", { name: "Create ticket type for North Star Sessions" });
    const name = within(form).getByLabelText("Ticket name");
    await user.type(within(form).getByLabelText("Price (£)"), "7");
    await user.type(within(form).getByLabelText("Quantity available"), "2");
    name.setAttribute("disabled", "");
    fireEvent.submit(form);
    expect(screen.getByRole("status")).toHaveTextContent("Enter a ticket name");
    expect(createTicketOrderStore(localStorage).getTypesForEvent(promoterEvent.id)).toEqual([]);
    name.removeAttribute("disabled");
    await user.type(name, "Early");
    await user.click(within(form).getByRole("button", { name: "Create ticket type" }));
    expect(screen.getByRole("status")).toHaveTextContent("Ticket type created.");
  });

  it("reports unreadable ticket types and blocks reservations until storage is repaired", async () => {
    const user = userEvent.setup();
    localStorage.setItem("live-music-events", JSON.stringify([promoterEvent]));
    localStorage.setItem("live-music-ticket-types", "{bad");
    render(<EventsPage />);
    expect(screen.getByRole("alert")).toHaveTextContent("Stored ticket types are invalid.");
    expect(screen.queryByRole("form", { name: "Reserve tickets for North Star Sessions" })).not.toBeInTheDocument();
    localStorage.removeItem("live-music-ticket-types");
    await user.click(screen.getByRole("button", { name: "Retry ticket types" }));
    expect(screen.getByRole("form", { name: "Reserve tickets for North Star Sessions" })).toBeInTheDocument();
  });

  it("reports a non-error storage failure while loading ticket types", () => {
    localStorage.setItem("live-music-events", JSON.stringify([promoterEvent]));
    const original = Storage.prototype.getItem;
    const storage = vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key) {
      if (key === "live-music-ticket-types") throw "storage unavailable";
      return original.call(this, key);
    });
    try {
      render(<EventsPage />);
      expect(screen.getByRole("alert")).toHaveTextContent("Could not load ticket types.");
      expect(screen.queryByRole("form", { name: "Reserve tickets for North Star Sessions" })).not.toBeInTheDocument();
    } finally {
      storage.mockRestore();
    }
  });

  it("offers tickets when an upcoming event has no available performance slots", async () => {
    const user = userEvent.setup();
    const show = { ...promoterEvent, slots: promoterEvent.slots.map((slot) => ({ ...slot, status: "filled" as const })) };
    const store = createTicketOrderStore(localStorage);
    store.createType({ event: show, promoter: promoterAccount, name: "Early", pricePence: 700, quantity: 2 });
    localStorage.setItem("live-music-events", JSON.stringify([show]));
    render(<EventsPage />);
    const checkout = screen.getByRole("form", { name: "Reserve tickets for North Star Sessions" });
    await user.selectOptions(within(checkout).getByLabelText("Ticket type"),
      within(checkout).getByRole("option", { name: "Early" }));
    await user.type(within(checkout).getByLabelText("Name"), "Guest");
    await user.type(within(checkout).getByLabelText("Email"), "guest@example.test");
    await user.click(within(checkout).getByRole("button", { name: "Reserve tickets" }));
    expect(screen.getByRole("status")).toHaveTextContent("Reservation total: £7.00");
  });

  it("shows event ticket reservations to its promoter", () => {
    const ticketStore = createTicketOrderStore(localStorage);
    ticketStore.reserve({
      event: promoterEvent,
      attendeeName: "Guest Attendee",
      attendeeEmail: "guest@example.com",
      quantity: 1,
    });
    ticketStore.reserve({
      event: promoterEvent,
      attendeeName: "Another Guest",
      attendeeEmail: "another@example.com",
      quantity: 2,
    });
    localStorage.setItem(
      "live-music-events",
      JSON.stringify([promoterEvent]),
    );

    render(
      <EventsPage currentAccount={promoterAccount} />,
    );

    const reservations = screen.getByRole("region", {
      name: "Ticket reservations",
    });
    expect(reservations).toHaveTextContent("Tickets reserved: 3");
    expect(reservations).toHaveTextContent("Orders: 2");
    expect(reservations).toHaveTextContent("Guest Attendee");
    expect(reservations).toHaveTextContent("guest@example.com");
    expect(reservations).toHaveTextContent("1 ticket · £12.00");
    expect(reservations).toHaveTextContent("2 tickets · £24.00");
    expect(reservations)
      .toHaveTextContent("No payments have been processed.");
  });

  it.each([
    {
      failure: new Error("Storage is unavailable."),
      expected: "Storage is unavailable.",
    },
    {
      failure: "storage failure",
      expected: "Ticket reservation failed.",
    },
  ])("reports ticket storage failures", async ({
    failure,
    expected,
  }) => {
    const user = userEvent.setup();
    localStorage.setItem(
      "live-music-events",
      JSON.stringify([promoterEvent]),
    );
    vi.spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw failure;
      });

    render(<EventsPage />);

    const checkout = screen.getByRole("form", {
      name: "Reserve tickets for North Star Sessions",
    });
    await user.type(
      within(checkout).getByLabelText("Name"),
      "Guest Attendee",
    );
    await user.type(
      within(checkout).getByLabelText("Email"),
      "guest@example.com",
    );
    await user.click(
      within(checkout).getByRole("button", {
        name: "Reserve tickets",
      }),
    );

    expect(screen.getByRole("status"))
      .toHaveTextContent(expected);
  });

  it("does not offer event creation to bands", () => {
    render(<EventsPage currentAccount={bandAccount} />);

    expect(
      screen.queryByRole("button", {
        name: "Create event",
      }),
    ).not.toBeInTheDocument();
  });

  it("lets a venue publish a calendar of available dates", async () => {
    const user = userEvent.setup();

    render(<EventsPage currentAccount={venueAccount} />);

    await user.click(
      screen.getByLabelText("Use an availability calendar"),
    );
    await user.type(
      screen.getByLabelText("Available date"),
      "2027-02-14",
    );
    await user.click(
      screen.getByRole("button", {
        name: "Add available date",
      }),
    );

    expect(screen.getByRole("status"))
      .toHaveTextContent("Venue availability updated.");
    expect(
      createVenueBookingStore(localStorage)
        .getAvailability(venueAccount.id),
    ).toEqual({
      venueId: venueAccount.id,
      calendarEnabled: true,
      availableDates: ["2027-02-14"],
    });

    await user.click(
      screen.getByRole("button", {
        name: "Remove 2027-02-14 from availability",
      }),
    );
    expect(
      createVenueBookingStore(localStorage)
        .getAvailability(venueAccount.id).availableDates,
    ).toEqual([]);
  });

  it("lets promoters request a venue and venues accept the request", async () => {
    const user = userEvent.setup();
    const eventWithoutVenue = {
      ...promoterEvent,
      venueId: undefined,
    };
    localStorage.setItem(
      "live-music-events",
      JSON.stringify([eventWithoutVenue]),
    );
    createProfileStore(localStorage).save(
      createBasicProfile(venueAccount),
    );

    const promoterPage = render(
      <EventsPage currentAccount={promoterAccount} />,
    );
    await user.selectOptions(
      screen.getByLabelText(
        "Venue for North Star Sessions",
      ),
      venueAccount.id,
    );
    await user.click(
      screen.getByRole("button", {
        name: "Request venue for North Star Sessions",
      }),
    );

    expect(screen.getByRole("status"))
      .toHaveTextContent(
        "Venue request sent for North Star Sessions.",
      );
    promoterPage.unmount();

    const venuePage = render(
      <EventsPage currentAccount={venueAccount} />,
    );
    await user.click(
      screen.getByRole("button", {
        name: "Accept venue request for North Star Sessions",
      }),
    );

    expect(screen.getByRole("status"))
      .toHaveTextContent("Venue booking confirmed.");
    expect(
      JSON.parse(
        localStorage.getItem("live-music-events") ?? "[]",
      )[0],
    ).toHaveProperty("venueId", venueAccount.id);

    venuePage.unmount();
    render(
      <EventsPage currentAccount={promoterAccount} />,
    );
    expect(
      screen.getByRole("region", {
        name: "Venue bookings for your events",
      }),
    ).toHaveTextContent(
      "Venue booking confirmed with The Lantern Room.",
    );
  });

  it("does not offer a calendar venue on an unavailable event date", () => {
    const eventWithoutVenue = {
      ...promoterEvent,
      venueId: undefined,
    };
    localStorage.setItem(
      "live-music-events",
      JSON.stringify([eventWithoutVenue]),
    );
    createProfileStore(localStorage).save(
      createBasicProfile(venueAccount),
    );
    createVenueBookingStore(localStorage).saveAvailability(
      venueAccount,
      true,
      ["2027-03-14"],
    );

    render(<EventsPage currentAccount={promoterAccount} />);

    expect(
      screen.getByLabelText("Venue for North Star Sessions")
        .querySelector(`option[value="${venueAccount.id}"]`),
    ).toBeNull();
  });

  it("shows a pending venue request if its profile is unavailable", () => {
    const eventWithoutVenue = {
    ...promoterEvent,
    venueId: undefined,
    };
    localStorage.setItem(
    "live-music-events",
    JSON.stringify([eventWithoutVenue]),
    );
    createVenueBookingStore(localStorage).request({
    eventId: eventWithoutVenue.id,
    promoter: promoterAccount,
    venueId: "missing-venue-profile",
    });

    render(<EventsPage currentAccount={promoterAccount} />);

    expect(
    screen.getByRole("region", {
      name: "Venue bookings for your events",
    }),
    ).toHaveTextContent(
    "Venue request pending with missing-venue-profile.",
    );
  });

  it("reports when an event closes before a venue request is sent", async () => {
    const user = userEvent.setup();
    const eventWithoutVenue = {
    ...promoterEvent,
    venueId: undefined,
    };
    localStorage.setItem(
    "live-music-events",
    JSON.stringify([eventWithoutVenue]),
    );
    createProfileStore(localStorage).save(
    createBasicProfile(venueAccount),
    );
    render(<EventsPage currentAccount={promoterAccount} />);

    createEventStore(localStorage).save({
    ...eventWithoutVenue,
    status: "completed",
    });
    await user.selectOptions(
    screen.getByLabelText(
      "Venue for North Star Sessions",
    ),
    venueAccount.id,
    );
    await user.click(
    screen.getByRole("button", {
      name: "Request venue for North Star Sessions",
    }),
    );

    expect(screen.getByRole("status"))
    .toHaveTextContent(
      "Only open events can request a venue.",
    );
  });

  it("reports missing events in a venue request inbox", async () => {
    const eventWithoutVenue = {
    ...promoterEvent,
    venueId: undefined,
    };
    localStorage.setItem(
    "live-music-events",
    JSON.stringify([eventWithoutVenue]),
    );
    const request = createVenueBookingStore(localStorage)
    .request({
      eventId: eventWithoutVenue.id,
      promoter: promoterAccount,
      venueId: venueAccount.id,
    });
    localStorage.setItem("live-music-events", "[]");

    const user = userEvent.setup();
    render(<EventsPage currentAccount={venueAccount} />);
    const inbox = screen.getByRole("region", {
    name: "Venue booking requests",
    });
    expect(inbox).toHaveTextContent(
    "Requested by North Star",
    );
    expect(inbox).not.toHaveTextContent("19:00");

    await user.click(
    screen.getByRole("button", {
      name: `Accept venue request for ${request.eventTitle}`,
    }),
    );
    expect(screen.getByRole("status"))
    .toHaveTextContent("Event not found.");
  });

  it("lets a venue reject a request so a promoter can try again", async () => {
    const user = userEvent.setup();
    const eventWithoutVenue = {
    ...promoterEvent,
    venueId: undefined,
    };
    localStorage.setItem(
    "live-music-events",
    JSON.stringify([eventWithoutVenue]),
    );
    createProfileStore(localStorage).save(
    createBasicProfile(venueAccount),
    );

    const promoterPage = render(
    <EventsPage currentAccount={promoterAccount} />,
    );
    await user.selectOptions(
    screen.getByLabelText(
      "Venue for North Star Sessions",
    ),
    venueAccount.id,
    );
    await user.click(
    screen.getByRole("button", {
      name: "Request venue for North Star Sessions",
    }),
    );
    promoterPage.unmount();

    render(<EventsPage currentAccount={venueAccount} />);
    await user.click(
    screen.getByRole("button", {
      name: "Reject venue request for North Star Sessions",
    }),
    );
    expect(screen.getByRole("status"))
    .toHaveTextContent("Venue request rejected.");

    const promoterRetryPage = render(
    <EventsPage currentAccount={promoterAccount} />,
    );
    const requestSection = screen.getByRole("region", {
    name: "Venue bookings for your events",
    });
    expect(requestSection)
    .toHaveTextContent("Previous venue request rejected.");
    expect(
    within(requestSection).getByLabelText(
      "Venue for North Star Sessions",
    ),
    ).toBeInTheDocument();
    promoterRetryPage.unmount();
  });

  it("reports errors while saving venue availability", async () => {
    const user = userEvent.setup();
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    setItem.mockImplementationOnce(() => {
    throw new Error("Storage is unavailable.");
    });

    render(<EventsPage currentAccount={venueAccount} />);
    const calendarToggle = screen.getByLabelText(
    "Use an availability calendar",
    );
    await user.click(calendarToggle);
    expect(screen.getByRole("status"))
    .toHaveTextContent("Storage is unavailable.");

    setItem.mockImplementationOnce(() => {
    throw "storage failure";
    });
    await user.click(calendarToggle);
    expect(screen.getByRole("status"))
    .toHaveTextContent(
      "Venue availability could not be updated.",
    );
  });

  it("reports unknown failures when sending venue requests", async () => {
    const user = userEvent.setup();
    const eventWithoutVenue = {
    ...promoterEvent,
    venueId: undefined,
    };
    localStorage.setItem(
    "live-music-events",
    JSON.stringify([eventWithoutVenue]),
    );
    createProfileStore(localStorage).save(
    createBasicProfile(venueAccount),
    );
    vi.spyOn(Storage.prototype, "setItem")
    .mockImplementation(() => {
      throw "storage failure";
    });

    render(<EventsPage currentAccount={promoterAccount} />);
    await user.selectOptions(
    screen.getByLabelText(
      "Venue for North Star Sessions",
    ),
    venueAccount.id,
    );
    await user.click(
    screen.getByRole("button", {
      name: "Request venue for North Star Sessions",
    }),
    );

    expect(screen.getByRole("status"))
    .toHaveTextContent("Venue request could not be sent.");
  });

  it("reports unknown failures when responding to venue requests", async () => {
    const eventWithoutVenue = {
    ...promoterEvent,
    venueId: undefined,
    };
    localStorage.setItem(
    "live-music-events",
    JSON.stringify([eventWithoutVenue]),
    );
    createProfileStore(localStorage).save(
    createBasicProfile(venueAccount),
    );
    createVenueBookingStore(localStorage).request({
    eventId: eventWithoutVenue.id,
    promoter: promoterAccount,
    venueId: venueAccount.id,
    });
    vi.spyOn(Storage.prototype, "setItem")
    .mockImplementation(() => {
      throw "storage failure";
    });

    const user = userEvent.setup();
    render(<EventsPage currentAccount={venueAccount} />);
    await user.click(
    screen.getByRole("button", {
      name: "Accept venue request for North Star Sessions",
    }),
    );

    expect(screen.getByRole("status"))
    .toHaveTextContent(
      "Venue request could not be updated.",
    );
  });

  it("shows a promoter applications for their events only", () => {
    const promoterEvent = {
      ...event,
      promoterId: promoterAccount.id,
    };
    const anotherPromoterEvent = {
      ...event,
      id: "event-other",
      promoterId: "another-promoter",
      title: "Another promoter's event",
    };
    const application = {
      id: "application-1",
      eventId: promoterEvent.id,
      bandId: bandAccount.id,
      bandName: bandAccount.username,
      message: "We would love to play.",
      status: "pending",
      createdAt: "2027-01-01T12:00:00.000Z",
    };

    localStorage.setItem(
      "live-music-events",
      JSON.stringify([
        promoterEvent,
        anotherPromoterEvent,
      ]),
    );
    localStorage.setItem(
      "live-music-applications",
      JSON.stringify([
        application,
        {
          ...application,
          id: "application-other",
          eventId: anotherPromoterEvent.id,
          bandName: "Other Band",
        },
      ]),
    );

    render(
      <EventsPage currentAccount={promoterAccount} />,
    );

    const inbox = screen.getByRole("region", {
      name: "Applications to your events",
    });
    expect(inbox).toHaveTextContent("The Night Owls");
    expect(inbox).toHaveTextContent("North Star Sessions");
    expect(inbox).toHaveTextContent("19:30");
    expect(inbox).toHaveTextContent("Pending");
    expect(inbox).not.toHaveTextContent("Other Band");
  });

  it("shows an empty state for a promoter with no applications", () => {
    render(
      <EventsPage currentAccount={promoterAccount} />,
    );

    expect(
      screen.getByText("No applications received yet."),
    ).toBeInTheDocument();
  });

  it("discards unconfirmed legacy slot applications", () => {
    localStorage.setItem(
      "live-music-events",
      JSON.stringify([{
        ...event,
        promoterId: promoterAccount.id,
      }]),
    );
    localStorage.setItem(
      "live-music-applications",
      JSON.stringify([{
        id: "application-stale",
        eventId: event.id,
        slotId: "missing-slot",
        bandId: bandAccount.id,
        bandName: bandAccount.username,
        message: "",
        status: "pending",
        createdAt: "2027-01-01T12:00:00.000Z",
      }]),
    );

    render(
      <EventsPage currentAccount={promoterAccount} />,
    );

    expect(screen.getByText("No applications received yet.")).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("live-music-applications") ?? "[]")).toEqual([]);
  });

  it("asks signed-out users to sign in as a promoter", () => {
    render(<EventsPage />);

    expect(
      screen.queryByRole("button", {
        name: "Create event",
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "Sign in with a promoter account to publish events.",
      ),
    ).toBeInTheDocument();
  });

  it("shows all arrangements and resolves venue labels", () => {
    const events = [
      event,
      { ...event, id: "event-2", venueId: "unknown" },
      { ...event, id: "event-3", venueId: undefined },
    ];

    localStorage.setItem(
      "live-music-events",
      JSON.stringify(events),
    );

    render(
      <EventsPage currentAccount={promoterAccount} />,
    );

    expect(
      screen.getAllByText(/Fixed fee £50.00/),
    ).toHaveLength(3);
    expect(
      screen.getAllByText(/30% of gross ticket revenue/),
    ).toHaveLength(3);
    expect(
      screen.getAllByText(/60% door split/),
    ).toHaveLength(3);
    expect(
      screen.getAllByText(/£30.00 guarantee \+ 40%/),
    ).toHaveLength(3);
    expect(
      screen.getAllByText(/No guarantee/),
    ).toHaveLength(3);
    expect(
      screen.getByText("The Lantern Room"),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText(
        "No venue booked through Harmonise",
      ),
    ).toHaveLength(2);
  });

  it("publishes an event and lists it", async () => {
    const user = userEvent.setup();

    render(
      <EventsPage currentAccount={promoterAccount} />,
    );
    await user.click(
      screen.getByRole("button", {
        name: "Create event",
      }),
    );
    fillNewEventForm();
    await user.click(
      screen.getByRole("button", {
        name: "Publish event",
      }),
    );

    expect(
      await screen.findByText("Event published."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        name: "New night",
      }),
    ).toBeInTheDocument();

    const storedEvents = JSON.parse(
      localStorage.getItem("live-music-events") ?? "[]",
    ) as LiveEvent[];

    expect(storedEvents[0].promoterId)
      .toBe(promoterAccount.id);
  });

  it("lets a band filter gigs and submit a pending application", async () => {
    const user = userEvent.setup();
    localStorage.setItem(
      "live-music-events",
      JSON.stringify([event]),
    );

    render(<EventsPage currentAccount={bandAccount} />);

    await user.type(
      screen.getByLabelText("Filter by location"),
      "camden",
    );
    fireEvent.change(
      screen.getByLabelText("Filter by date"),
      { target: { value: "2027-02-14" } },
    );
    expect(
      screen.getByRole("heading", {
        name: "North Star Sessions",
      }),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", {
        name: "Apply for North Star Sessions",
      }),
    );

    expect(
      screen.getByRole("status"),
    ).toHaveTextContent("Application sent for North Star Sessions.");
    expect(
      screen.getByText("Application pending"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", {
        name: "Applications to your events",
      }),
    ).not.toBeInTheDocument();
    expect(
      JSON.parse(
        localStorage.getItem("live-music-applications") ?? "[]",
      ),
    ).toHaveLength(1);
  });

  it("shows an empty result when filters exclude available gigs", async () => {
    const user = userEvent.setup();
    localStorage.setItem(
      "live-music-events",
      JSON.stringify([event]),
    );

    render(<EventsPage currentAccount={bandAccount} />);
    await user.type(
      screen.getByLabelText("Filter by location"),
      "Brighton",
    );

    expect(
      screen.getByText(
        "No available gigs match your filters.",
      ),
    ).toBeInTheDocument();
  });

  it("reports application storage errors", async () => {
    const user = userEvent.setup();
    localStorage.setItem(
      "live-music-events",
      JSON.stringify([event]),
    );
    vi.spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("Storage is unavailable.");
      });

    render(<EventsPage currentAccount={bandAccount} />);
    await user.click(
      screen.getByRole("button", {
        name: "Apply for North Star Sessions",
      }),
    );

    expect(
      screen.getByRole("status"),
    ).toHaveTextContent("Storage is unavailable.");
  });

  it("reports an unknown application storage failure", async () => {
    const user = userEvent.setup();
    localStorage.setItem(
      "live-music-events",
      JSON.stringify([event]),
    );
    vi.spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw "storage failure";
      });

    render(<EventsPage currentAccount={bandAccount} />);
    await user.click(
      screen.getByRole("button", {
        name: "Apply for North Star Sessions",
      }),
    );

    expect(
      screen.getByRole("status"),
    ).toHaveTextContent("Application could not be sent.");
  });

  it("reports storage errors when publishing", async () => {
    const user = userEvent.setup();

    vi.spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("Storage is unavailable.");
      });

    render(
      <EventsPage currentAccount={promoterAccount} />,
    );
    await user.click(
      screen.getByRole("button", {
        name: "Create event",
      }),
    );
    fillNewEventForm();
    await user.click(
      screen.getByRole("button", {
        name: "Publish event",
      }),
    );

    expect(
      await screen.findByRole("status"),
    ).toHaveTextContent("Storage is unavailable.");
  });

  it("reports an unknown storage failure", async () => {
    const user = userEvent.setup();

    vi.spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw "storage failure";
      });

    render(
      <EventsPage currentAccount={promoterAccount} />,
    );
    await user.click(
      screen.getByRole("button", {
        name: "Create event",
      }),
    );
    fillNewEventForm();
    await user.click(
      screen.getByRole("button", {
        name: "Publish event",
      }),
    );

    expect(
      await screen.findByRole("status"),
    ).toHaveTextContent(
      "Event could not be published.",
    );
  });

  it("lets a promoter invite one applicant and bulk-decline selected applicants", async () => {
    const user = userEvent.setup();
    localStorage.setItem(
    "live-music-events",
    JSON.stringify([promoterEvent]),
    );
    localStorage.setItem(
    "live-music-applications",
    JSON.stringify([
      applicationFor(bandAccount, "application-band"),
      applicationFor(
        secondBandAccount,
        "application-second-band",
      ),
    ]),
    );

    render(
    <EventsPage currentAccount={promoterAccount} />,
    );

    const secondBandCheckbox = screen.getByRole(
    "checkbox",
    { name: /Second Band/ },
    );
    await user.click(secondBandCheckbox);
    await user.click(secondBandCheckbox);
    await user.click(secondBandCheckbox);
    await fillInvitation(user, "The Night Owls");
    await user.click(
    screen.getByRole("button", {
      name: "Invite The Night Owls",
    }),
    );

    expect(screen.getByRole("status"))
    .toHaveTextContent("Invitation sent to The Night Owls.");
    expect(within(screen.getByRole("form", { name: "Invitation for Second Band" }))
      .queryByRole("option", { name: /19:30/ })).not.toBeInTheDocument();

    await user.click(
    screen.getByRole("button", {
      name: "Decline selected applications (1)",
    }),
    );

    expect(screen.getByRole("status"))
    .toHaveTextContent("Selected applications declined.");
    expect(
    JSON.parse(
      localStorage.getItem("live-music-applications") ?? "[]",
    ).map((application: { status: string }) => application.status),
    ).toEqual(["invited", "declined"]);
  });

  it("lets a promoter decline an individual application", async () => {
    const user = userEvent.setup();
    localStorage.setItem(
    "live-music-events",
    JSON.stringify([promoterEvent]),
    );
    localStorage.setItem(
    "live-music-applications",
    JSON.stringify([
      applicationFor(bandAccount, "application-band"),
    ]),
    );

    render(
    <EventsPage currentAccount={promoterAccount} />,
    );
    await user.click(
    screen.getByRole("checkbox", {
      name: /The Night Owls/,
    }),
    );
    await user.click(
    screen.getByRole("button", {
      name: "Decline The Night Owls application",
    }),
    );

    expect(screen.getByRole("status"))
    .toHaveTextContent(
      "Declined application from The Night Owls.",
    );
    expect(
    JSON.parse(
      localStorage.getItem("live-music-applications") ?? "[]",
    )[0].status,
    ).toBe("declined");
  });

  it("lets a band accept an invitation and shows the confirmed booking to both accounts", async () => {
    const user = userEvent.setup();
    localStorage.setItem(
    "live-music-events",
    JSON.stringify([promoterEvent]),
    );
    localStorage.setItem(
    "live-music-applications",
    JSON.stringify([
      applicationFor(
        bandAccount,
        "application-band",
        "invited",
      ),
    ]),
    );

    const bandPage = render(
    <EventsPage currentAccount={bandAccount} />,
    );
    await user.click(
    screen.getByRole("button", {
      name: "Accept invitation for 19:30",
    }),
    );

    expect(screen.getByRole("status"))
    .toHaveTextContent("Booking confirmed for 19:30.");
    expect(
    screen.getByRole("region", {
      name: "Confirmed bookings",
    }),
    ).toHaveTextContent("Fixed fee £50.00");
    expect(
    screen.queryByRole("button", {
      name: "Apply for North Star Sessions",
    }),
    ).not.toBeInTheDocument();

    bandPage.unmount();
    const promoterPage = render(
    <EventsPage currentAccount={promoterAccount} />,
    );

    expect(
    screen.getByRole("region", {
      name: "Confirmed bookings",
    }),
    ).toHaveTextContent("The Night Owls");
    expect(
    screen.getByRole("region", {
      name: "Applications to your events",
    }),
    ).toHaveTextContent("Booking confirmed");

    promoterPage.unmount();
    render(<EventsPage currentAccount={venueAccount} />);
    expect(
    screen.getByRole("region", {
      name: "Confirmed bookings",
    }),
    ).toHaveTextContent("No confirmed bookings yet.");
  });

  it("completes a past event and lets its promoter review the band", async () => {
    const user = userEvent.setup();
    const pastEvent = {
    ...promoterEvent,
    startsAt: pastStartAt,
    venueId: undefined,
    slots: promoterEvent.slots.slice(0, 1),
    };
    const booking = {
    id: "booking-review",
    applicationId: "application-review",
    eventId: pastEvent.id,
    eventTitle: pastEvent.title,
    slotId: pastEvent.slots[0].id,
    promoterId: promoterAccount.id,
    bandId: bandAccount.id,
    bandName: bandAccount.username,
    venueId: venueAccount.id,
    startsAt: pastEvent.startsAt,
    financialTerms: pastEvent.slots[0].financialTerms,
    status: "confirmed",
    confirmedAt: "2026-01-01T12:00:00.000Z",
    };

    localStorage.setItem(
    "live-music-events",
    JSON.stringify([pastEvent]),
    );
    localStorage.setItem(
    "live-music-applications",
    JSON.stringify([{
      ...applicationFor(
        bandAccount,
        "application-review",
        "invited",
      ),
      status: "accepted",
      respondedAt: "2026-01-01T12:00:00.000Z",
      booking,
    }]),
    );

    render(
    <EventsPage currentAccount={promoterAccount} />,
    );

    expect(
    screen.queryByRole("form", {
      name: "Review The Night Owls",
    }),
    ).not.toBeInTheDocument();

    await user.click(
    screen.getByRole("button", {
      name: "Mark North Star Sessions complete",
    }),
    );
    const reviewForm = screen.getByRole("form", {
    name: "Review The Night Owls",
    });

    for (const category of [
    "Reliability",
    "Communication",
    "Professionalism",
    "Payment reliability",
    "Organisation",
    "Fairness",
    ]) {
    await user.selectOptions(
      within(reviewForm).getByLabelText(category),
      "5",
    );
    }

    await user.type(
    within(reviewForm).getByLabelText("Written feedback"),
    "A great event.",
    );
    await user.click(
    within(reviewForm).getByRole("button", {
      name: "Submit review for The Night Owls",
    }),
    );

    expect(screen.getByRole("status"))
    .toHaveTextContent("Review submitted for The Night Owls.");
    expect(
    JSON.parse(
      localStorage.getItem("live-music-events") ?? "[]",
    )[0].status,
    ).toBe("completed");
    expect(
    JSON.parse(
      localStorage.getItem("live-music-reviews") ?? "[]",
    ),
    ).toHaveLength(1);
  });

  it("lets a promoter and venue review each other without a band booking", async () => {
    const user = userEvent.setup();
    const completedEvent = { ...promoterEvent, startsAt: pastStartAt, status: "completed" as const };
    confirmVenueBookingFor(completedEvent);
    const page = render(<EventsPage currentAccount={promoterAccount} />);
    const form = screen.getByRole("form", { name: "Review account-venue" });
    for (const label of ["Reliability", "Communication", "Professionalism", "Payment reliability", "Organisation", "Fairness"]) {
      await user.selectOptions(within(form).getByLabelText(label), "5");
    }
    await user.type(within(form).getByLabelText("Written feedback"), "Good event.");
    await user.click(within(form).getByRole("button", { name: "Submit review for account-venue" }));
    expect(screen.queryByRole("form", { name: "Review account-venue" })).not.toBeInTheDocument();
    page.unmount();
    render(<EventsPage currentAccount={venueAccount} />);
    expect(screen.getByRole("form", { name: "Review account-promoter" })).toBeInTheDocument();
  });

  it("offers reviews only to confirmed event participants", () => {
    const completedEvent = {
    ...promoterEvent,
    startsAt: pastStartAt,
    venueId: venueAccount.id,
    status: "completed" as const,
    slots: promoterEvent.slots.slice(0, 1),
    };
    const application = acceptedApplicationFor(
    bandAccount,
    completedEvent,
    "application-role-reviews",
    );
    localStorage.setItem(
    "live-music-events",
    JSON.stringify([completedEvent]),
    );
    confirmVenueBookingFor(completedEvent);
    localStorage.setItem(
    "live-music-applications",
    JSON.stringify([application]),
    );

    const bandPage = render(
    <EventsPage currentAccount={bandAccount} />,
    );
    expect(
    screen.getByRole("form", {
      name: "Review account-promoter",
    }),
    ).toBeInTheDocument();
    expect(
    screen.getByRole("form", {
      name: "Review account-venue",
    }),
    ).toBeInTheDocument();

    bandPage.unmount();
    const promoterPage = render(
    <EventsPage currentAccount={promoterAccount} />,
    );
    expect(
    screen.getByRole("form", {
      name: "Review The Night Owls",
    }),
    ).toBeInTheDocument();
    expect(
    screen.getByRole("form", {
      name: "Review account-venue",
    }),
    ).toBeInTheDocument();

    promoterPage.unmount();
    render(<EventsPage currentAccount={venueAccount} />);
    expect(
    screen.getByRole("form", {
      name: "Review The Night Owls",
    }),
    ).toBeInTheDocument();
    expect(
    screen.getByRole("form", {
      name: "Review account-promoter",
    }),
    ).toBeInTheDocument();
  });

  it("allows band and promoter reviews without a venue", () => {
    const completedEvent = {
    ...promoterEvent,
    startsAt: pastStartAt,
    venueId: undefined,
    status: "completed" as const,
    slots: promoterEvent.slots.slice(0, 1),
    };
    const application = acceptedApplicationFor(
    bandAccount,
    completedEvent,
    "application-venue-free",
    );
    localStorage.setItem(
    "live-music-events",
    JSON.stringify([completedEvent]),
    );
    localStorage.setItem(
    "live-music-applications",
    JSON.stringify([application]),
    );

    const bandPage = render(
    <EventsPage currentAccount={bandAccount} />,
    );
    expect(
    screen.getByRole("form", {
      name: "Review account-promoter",
    }),
    ).toBeInTheDocument();
    expect(
    screen.queryByRole("form", {
      name: "Review account-venue",
    }),
    ).not.toBeInTheDocument();

    bandPage.unmount();
    render(
    <EventsPage currentAccount={promoterAccount} />,
    );
    expect(
    screen.getByRole("form", {
      name: "Review The Night Owls",
    }),
    ).toBeInTheDocument();
    expect(
    screen.queryByRole("form", {
      name: "Review account-venue",
    }),
    ).not.toBeInTheDocument();
  });

  it("does not expose completed bookings to signed-out users", () => {
    const completedEvent = {
    ...promoterEvent,
    startsAt: pastStartAt,
    status: "completed" as const,
    slots: promoterEvent.slots.slice(0, 1),
    };
    localStorage.setItem(
    "live-music-events",
    JSON.stringify([completedEvent]),
    );
    localStorage.setItem(
    "live-music-applications",
    JSON.stringify([
      acceptedApplicationFor(
        bandAccount,
        completedEvent,
        "application-signed-out",
      ),
    ]),
    );

    render(<EventsPage />);

    expect(
    screen.queryByRole("region", {
      name: "Reviews to submit",
    }),
    ).not.toBeInTheDocument();
  });

  it("shows cancelled promoter events as cancelled", () => {
    localStorage.setItem(
    "live-music-events",
    JSON.stringify([{
      ...promoterEvent,
      status: "cancelled",
    }]),
    );

    render(
    <EventsPage currentAccount={promoterAccount} />,
    );

    expect(
    screen.getByText("Cancelled"),
    ).toBeInTheDocument();
  });

  it("reports an error when a promoter cannot complete an event", async () => {
    const user = userEvent.setup();
    const secondPastEvent = {
    ...promoterEvent,
    id: "event-second-past",
    title: "Second Past Event",
    startsAt: pastStartAt,
    };
    localStorage.setItem(
    "live-music-events",
    JSON.stringify([
      {
        ...promoterEvent,
        startsAt: pastStartAt,
      },
      secondPastEvent,
    ]),
    );

    render(
    <EventsPage currentAccount={promoterAccount} />,
    );
    const storageWrite = vi.spyOn(
    Storage.prototype,
    "setItem",
    );
    storageWrite.mockImplementationOnce(() => {
    throw new Error("Storage is unavailable.");
    });

    await user.click(
    screen.getByRole("button", {
      name: "Mark North Star Sessions complete",
    }),
    );

    expect(screen.getByRole("status"))
    .toHaveTextContent("Storage is unavailable.");

    storageWrite.mockImplementationOnce(() => {
    throw "unavailable";
    });
    await user.click(
    screen.getByRole("button", {
      name: "Mark Second Past Event complete",
    }),
    );
    expect(screen.getByRole("status"))
    .toHaveTextContent("Event could not be completed.");
  });

  it("reports an error when a review cannot be saved", async () => {
    const user = userEvent.setup();
    const pastEvent = {
    ...promoterEvent,
    startsAt: pastStartAt,
    slots: promoterEvent.slots.slice(0, 1),
    status: "completed" as const,
    };
    const booking = {
    id: "booking-review-error",
    applicationId: "application-review-error",
    eventId: pastEvent.id,
    eventTitle: pastEvent.title,
    slotId: pastEvent.slots[0].id,
    promoterId: promoterAccount.id,
    bandId: bandAccount.id,
    bandName: bandAccount.username,
    venueId: pastEvent.venueId,
    startsAt: pastEvent.startsAt,
    financialTerms: pastEvent.slots[0].financialTerms,
    status: "confirmed",
    confirmedAt: "2026-01-01T12:00:00.000Z",
    };
    localStorage.setItem(
    "live-music-events",
    JSON.stringify([pastEvent]),
    );
    localStorage.setItem(
    "live-music-applications",
    JSON.stringify([{
      ...applicationFor(
        bandAccount,
        "application-review-error",
        "invited",
      ),
      status: "accepted",
      respondedAt: "2026-01-01T12:00:00.000Z",
      booking,
    }]),
    );

    render(
    <EventsPage currentAccount={promoterAccount} />,
    );
    const storageWrite = vi.spyOn(
    Storage.prototype,
    "setItem",
    );
    storageWrite.mockImplementationOnce(() => {
    throw new Error("Storage is unavailable.");
    });

    const reviewForm = screen.getByRole("form", {
    name: "Review The Night Owls",
    });
    for (const category of [
    "Reliability",
    "Communication",
    "Professionalism",
    "Payment reliability",
    "Organisation",
    "Fairness",
    ]) {
    await user.selectOptions(
      within(reviewForm).getByLabelText(category),
      "5",
    );
    }
    await user.type(
    within(reviewForm).getByLabelText("Written feedback"),
    "A great event.",
    );
    await user.click(
    within(reviewForm).getByRole("button", {
      name: "Submit review for The Night Owls",
    }),
    );

    expect(screen.getByRole("status"))
    .toHaveTextContent("Storage is unavailable.");

    storageWrite.mockImplementationOnce(() => {
    throw "unavailable";
    });
    await user.click(
    within(reviewForm).getByRole("button", {
      name: "Submit review for The Night Owls",
    }),
    );
    expect(screen.getByRole("status"))
    .toHaveTextContent("Review could not be submitted.");

    within(reviewForm)
    .getByLabelText("Written feedback")
    .removeAttribute("name");
    fireEvent.submit(reviewForm);
    expect(screen.getByRole("status"))
    .toHaveTextContent("Add written feedback.");
  });

  it("lets a band decline an invitation without creating a booking", async () => {
    const user = userEvent.setup();
    localStorage.setItem(
    "live-music-events",
    JSON.stringify([promoterEvent]),
    );
    localStorage.setItem(
    "live-music-applications",
    JSON.stringify([
      applicationFor(
        bandAccount,
        "application-band",
        "invited",
      ),
    ]),
    );

    render(<EventsPage currentAccount={bandAccount} />);
    await user.click(
    screen.getByRole("button", {
      name: "Decline invitation for 19:30",
    }),
    );

    expect(screen.getByRole("status"))
    .toHaveTextContent("Invitation declined for 19:30.");
    expect(
    screen.getByText("No invitations received yet."),
    ).toBeInTheDocument();
    expect(
    screen.getByRole("region", {
      name: "Confirmed bookings",
    }),
    ).toHaveTextContent("No confirmed bookings yet.");
  });

  it("reports invitations that refer to unavailable slots", () => {
    localStorage.setItem(
    "live-music-events",
    JSON.stringify([promoterEvent]),
    );
    localStorage.setItem(
    "live-music-applications",
    JSON.stringify([
      {
        ...applicationFor(
          bandAccount,
          "application-stale-invitation",
          "invited",
        ),
        invitation: { ...applicationFor(bandAccount, "application-stale-invitation", "invited").invitation,
          slotId: "missing-slot" },
      },
    ]),
    );

    render(<EventsPage currentAccount={bandAccount} />);

    expect(screen.getByRole("alert"))
    .toHaveTextContent(
      "This invitation refers to an unavailable event or performance slot.",
    );
  });

  it("reports errors when a promoter invitation cannot be saved", async () => {
    const user = userEvent.setup();
    localStorage.setItem(
    "live-music-events",
    JSON.stringify([promoterEvent]),
    );
    localStorage.setItem(
    "live-music-applications",
    JSON.stringify([
      applicationFor(bandAccount, "application-band"),
    ]),
    );

    render(
    <EventsPage currentAccount={promoterAccount} />,
    );
    await fillInvitation(user, "The Night Owls");
    vi.spyOn(Storage.prototype, "setItem")
    .mockImplementation(() => {
      throw new Error("Storage is unavailable.");
    });

    await user.click(
    screen.getByRole("button", {
      name: "Invite The Night Owls",
    }),
    );

    expect(screen.getByRole("status"))
    .toHaveTextContent("Storage is unavailable.");
  });

  it("reports errors when an individual decline cannot be saved", async () => {
    const user = userEvent.setup();
    localStorage.setItem(
    "live-music-events",
    JSON.stringify([promoterEvent]),
    );
    localStorage.setItem(
    "live-music-applications",
    JSON.stringify([
      applicationFor(bandAccount, "application-band"),
    ]),
    );

    render(
    <EventsPage currentAccount={promoterAccount} />,
    );
    vi.spyOn(Storage.prototype, "setItem")
    .mockImplementation(() => {
      throw new Error("Storage is unavailable.");
    });

    await user.click(
    screen.getByRole("button", {
      name: "Decline The Night Owls application",
    }),
    );

    expect(screen.getByRole("status"))
    .toHaveTextContent("Storage is unavailable.");
  });

  it("reports errors when bulk declines cannot be saved", async () => {
    const user = userEvent.setup();
    localStorage.setItem(
    "live-music-events",
    JSON.stringify([promoterEvent]),
    );
    localStorage.setItem(
    "live-music-applications",
    JSON.stringify([
      applicationFor(bandAccount, "application-band"),
    ]),
    );

    render(
    <EventsPage currentAccount={promoterAccount} />,
    );
    await user.click(
    screen.getByRole("checkbox", {
      name: /The Night Owls/,
    }),
    );
    vi.spyOn(Storage.prototype, "setItem")
    .mockImplementation(() => {
      throw new Error("Storage is unavailable.");
    });

    await user.click(
    screen.getByRole("button", {
      name: "Decline selected applications (1)",
    }),
    );

    expect(screen.getByRole("status"))
    .toHaveTextContent("Storage is unavailable.");
  });

  it("reports errors when an invitation response cannot be saved", async () => {
    const user = userEvent.setup();
    localStorage.setItem(
    "live-music-events",
    JSON.stringify([promoterEvent]),
    );
    localStorage.setItem(
    "live-music-applications",
    JSON.stringify([
      applicationFor(
        bandAccount,
        "application-band",
        "invited",
      ),
    ]),
    );

    render(<EventsPage currentAccount={bandAccount} />);
    vi.spyOn(Storage.prototype, "setItem")
    .mockImplementation(() => {
      throw new Error("Storage is unavailable.");
    });

    await user.click(
    screen.getByRole("button", {
      name: "Accept invitation for 19:30",
    }),
    );

    expect(screen.getByRole("status"))
    .toHaveTextContent("Storage is unavailable.");
  });

  it("reports fallback errors for promoter and band actions", async () => {
    const user = userEvent.setup();
    const seed = (status: "pending" | "invited" = "pending") => {
    localStorage.setItem(
      "live-music-events",
      JSON.stringify([promoterEvent]),
    );
    localStorage.setItem(
      "live-music-applications",
      JSON.stringify([
        applicationFor(bandAccount, "application-band", status),
      ]),
    );
    };
    const failStorageWrite = () => {
    vi.spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw "storage failure";
      });
    };

    seed();
    const invitationPage = render(
    <EventsPage currentAccount={promoterAccount} />,
    );
    await fillInvitation(user, "The Night Owls");
    failStorageWrite();
    await user.click(
    screen.getByRole("button", {
      name: "Invite The Night Owls",
    }),
    );
    expect(screen.getByRole("status"))
    .toHaveTextContent("Invitation could not be sent.");
    invitationPage.unmount();
    vi.restoreAllMocks();

    seed();
    const declinePage = render(
    <EventsPage currentAccount={promoterAccount} />,
    );
    failStorageWrite();
    await user.click(
    screen.getByRole("button", {
      name: "Decline The Night Owls application",
    }),
    );
    expect(screen.getByRole("status"))
    .toHaveTextContent("Application could not be declined.");
    declinePage.unmount();
    vi.restoreAllMocks();

    seed();
    const bulkDeclinePage = render(
    <EventsPage currentAccount={promoterAccount} />,
    );
    await user.click(
    screen.getByRole("checkbox", {
      name: /The Night Owls/,
    }),
    );
    failStorageWrite();
    await user.click(
    screen.getByRole("button", {
      name: "Decline selected applications (1)",
    }),
    );
    expect(screen.getByRole("status"))
    .toHaveTextContent("Applications could not be declined.");
    bulkDeclinePage.unmount();
    vi.restoreAllMocks();

    seed("invited");
    render(<EventsPage currentAccount={bandAccount} />);
    failStorageWrite();
    await user.click(
    screen.getByRole("button", {
      name: "Accept invitation for 19:30",
    }),
    );
    expect(screen.getByRole("status"))
    .toHaveTextContent(
      "Invitation response could not be saved.",
    );
  });
});
