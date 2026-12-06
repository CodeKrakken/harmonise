import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { HasuraClient } from "../../../backend/hasura/hasuraClient";
import { SharedVenueAvailability } from "./SharedVenueAvailability";

function clientFor(request: (query: string, variables?: Record<string, unknown>) => Promise<unknown>): HasuraClient {
  return { request: async <T,>(query: string, variables?: Record<string, unknown>) =>
    await request(query, variables) as T };
}

describe("SharedVenueAvailability", () => {
  it("shows a venue's advertised dates without promising a booking", async () => {
    const request = vi.fn(async () => ({ venue_availability_by_pk: {
      venue_id: "venue", calendar_enabled: true, available_dates: ["2027-06-01", "2027-06-03"],
    } }));
    render(<SharedVenueAvailability client={clientFor(request)} venueId="venue" />);
    expect(await screen.findByText("2027-06-01")).toBeInTheDocument();
    expect(screen.getByText("2027-06-03")).toBeInTheDocument();
    expect(screen.getByText(/requests still require venue confirmation/i)).toBeInTheDocument();
  });

  it("distinguishes open dates from an empty advertised calendar", async () => {
    const request = vi.fn()
      .mockResolvedValueOnce({ venue_availability_by_pk: null })
      .mockResolvedValueOnce({ venue_availability_by_pk: {
        venue_id: "other", calendar_enabled: true, available_dates: [],
      } });
    const client = clientFor(request);
    const page = render(<SharedVenueAvailability client={client} venueId="venue" />);
    expect(await screen.findByText("Open to requests for any date.")).toBeInTheDocument();
    page.rerender(<SharedVenueAvailability client={client} venueId="other" />);
    expect(await screen.findByText("No dates currently advertised.")).toBeInTheDocument();
  });

  it("reports loading failures and retries without showing fabricated availability", async () => {
    const user = userEvent.setup();
    const request = vi.fn().mockRejectedValueOnce(new Error("Unavailable."))
      .mockResolvedValueOnce({ venue_availability_by_pk: null });
    render(<SharedVenueAvailability client={clientFor(request)} venueId="venue" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Unavailable.");
    expect(screen.queryByText("Open to requests for any date.")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry availability" }));
    expect(await screen.findByText("Open to requests for any date.")).toBeInTheDocument();
  });
});
