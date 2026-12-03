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
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";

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
  },
  { type: "door_split", bandPercentage: 60 },
  {
    type: "guaranteed_minimum_plus_percentage",
    minimumPence: 3000,
    percentage: 40,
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
    title: `Act ${index}`,
    genre: "Soul",
    startTime: "19:30",
    durationMinutes: 45,
    financialTerms,
    status: "available",
  })),
};

const promoterAccount: LocalAccount = {
  id: "account-promoter",
  name: "North Star",
  email: "northstar@example.com",
  accountType: "promoter",
};

const bandAccount: LocalAccount = {
  id: "account-band",
  name: "The Night Owls",
  email: "band@example.com",
  accountType: "band",
};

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
}

describe("EventsPage", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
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

  it("does not offer event creation to bands", () => {
    render(<EventsPage currentAccount={bandAccount} />);

    expect(
      screen.queryByRole("button", {
        name: "Create event",
      }),
    ).not.toBeInTheDocument();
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
      slotId: promoterEvent.slots[0].id,
      bandId: bandAccount.id,
      bandName: bandAccount.name,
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
    expect(inbox).toHaveTextContent("Act 0");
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

  it("reports applications that refer to unavailable slots", () => {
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
        bandName: bandAccount.name,
        message: "",
        status: "pending",
        createdAt: "2027-01-01T12:00:00.000Z",
      }]),
    );

    render(
      <EventsPage currentAccount={promoterAccount} />,
    );

    expect(screen.getByRole("alert"))
      .toHaveTextContent(
        "This application refers to an unavailable event or performance slot.",
      );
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
      screen.getAllByText(/30% of ticket revenue/),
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
    await user.type(
      screen.getByLabelText("Filter by genre"),
      "soul",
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
        name: "Apply for Act 0",
      }),
    );

    expect(
      screen.getByRole("status"),
    ).toHaveTextContent("Application sent for Act 0.");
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
        name: "Apply for Act 0",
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
        name: "Apply for Act 0",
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
});
