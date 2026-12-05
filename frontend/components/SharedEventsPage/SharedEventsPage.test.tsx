import {
  act,
  render,
  screen,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type { HasuraClient } from "../../../backend/hasura/hasuraClient";
import { sampleProfiles } from "../../../shared.data";
import { SharedEventsPage } from "./SharedEventsPage";

const eventRow = {
  id: "11111111-1111-4111-8111-111111111111",
  promoter_id: "promoter",
  title: "Shared soul night",
  description: "Independent music",
  starts_at: "2027-07-14T23:30:00Z",
  location: "Camden",
  ticket_price_pence: 1200,
  capacity: 100,
  status: "open",
  performance_slots: [{
    id: "22222222-2222-4222-8222-222222222222",
    title: "Opening act",
    genre: "Soul",
    start_time: "19:30:00",
    duration_minutes: 45,
    financial_terms: { type: "fixed_fee", amountPence: 5000 },
    status: "available",
  }],
  accepted_event_venues: [],
};

function clientFor(
  request: (query: string) => Promise<unknown>,
): HasuraClient {
  return {
    request: async <Data,>(query: string) =>
      await request(query) as Data,
  };
}

describe("SharedEventsPage", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("loads shared gigs and filters them using London dates", async () => {
    const user = userEvent.setup();
    const request = vi.fn(async () => ({ events: [eventRow] }));
    render(<SharedEventsPage client={clientFor(request)} />);

    expect(screen.getByRole("status"))
      .toHaveTextContent("Loading shared gigs");
    expect(await screen.findByText("Shared soul night"))
      .toBeInTheDocument();
    expect(request.mock.calls).toHaveLength(1);
    expect(screen.getByText(/15\/07\/2027, 0?0:30:00 BST/))
      .toBeInTheDocument();
    expect(screen.getByText(/Opening act.*Soul.*Fixed fee £50.00/))
      .toBeInTheDocument();
    expect(screen.getByText(/read-only preview/i))
      .toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /apply|reserve|publish/i }))
      .not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Filter by genre"), "jazz");
    expect(screen.getByText("No available gigs match your filters."))
      .toBeInTheDocument();
    await user.clear(screen.getByLabelText("Filter by genre"));
    await user.type(screen.getByLabelText("Filter by location"), "camden");
    await user.type(screen.getByLabelText("Filter by date"), "2027-07-15");
    expect(screen.getByText("Shared soul night")).toBeInTheDocument();
  });

  it("shows a backend error without using local events, and retries", async () => {
    const user = userEvent.setup();
    localStorage.setItem("live-music-events", JSON.stringify([{
      title: "Local-only event",
    }]));
    const request = vi.fn()
      .mockRejectedValueOnce(new Error("Backend unavailable."))
      .mockResolvedValueOnce({ events: [] });
    render(<SharedEventsPage client={clientFor(request)} />);

    expect(await screen.findByRole("alert"))
      .toHaveTextContent("Backend unavailable.");
    expect(screen.queryByText("Local-only event")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No events published yet."))
      .toBeInTheDocument();
  });

  it("shows a booked venue or states that its profile is unavailable", async () => {
    const request = vi.fn(async () => ({
      events: [{
        ...eventRow,
        accepted_event_venues: [{ venue_id: "venue-lantern-room" }],
      }],
    }));
    const client = clientFor(request);
    const page = render(
      <SharedEventsPage client={client} profiles={sampleProfiles} />,
    );
    expect(await screen.findByText("The Lantern Room"))
      .toBeInTheDocument();
    page.rerender(<SharedEventsPage client={client} profiles={[]} />);
    expect(screen.getByText("Venue profile unavailable"))
      .toBeInTheDocument();
  });

  it("reports non-Error failures", async () => {
    const request = vi.fn().mockRejectedValue("failure");
    render(<SharedEventsPage client={clientFor(request)} />);
    expect(await screen.findByRole("alert"))
      .toHaveTextContent("Could not load shared gigs.");
  });

  it("does not display stale results after the client changes", async () => {
    let resolveFirst: (value: unknown) => void = () => {};
    const first = clientFor(() => new Promise((resolve) => {
      resolveFirst = resolve;
    }));
    const second = clientFor(async () => ({ events: [] }));
    const page = render(<SharedEventsPage client={first} />);
    page.rerender(<SharedEventsPage client={second} />);
    expect(await screen.findByText("No events published yet."))
      .toBeInTheDocument();
    await act(async () => {
      resolveFirst({ events: [eventRow] });
    });
    expect(screen.queryByText("Shared soul night")).not.toBeInTheDocument();
  });

  it("does not display a stale error after the client changes", async () => {
    let rejectFirst: (reason: Error) => void = () => {};
    const first = clientFor(() => new Promise((_resolve, reject) => {
      rejectFirst = reject;
    }));
    const second = clientFor(async () => ({ events: [] }));
    const page = render(<SharedEventsPage client={first} />);
    page.rerender(<SharedEventsPage client={second} />);
    expect(await screen.findByText("No events published yet."))
      .toBeInTheDocument();
    await act(async () => {
      rejectFirst(new Error("Old request failed."));
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
