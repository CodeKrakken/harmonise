import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { HasuraClient } from "../../../backend/hasura/hasuraClient";
import type { LiveEvent, LocalAccount } from "../../../shared.types";
import { SharedReviews } from "./SharedReviews";

const band: LocalAccount = { id: "band", username: "Band", email: "band@example.test", accountType: "band" };
const promoter: LocalAccount = { id: "promoter", username: "Promoter", email: "p@example.test", accountType: "promoter" };
const venue: LocalAccount = { id: "venue", username: "Venue", email: "v@example.test", accountType: "venue" };
const event: LiveEvent = {
  id: "event", promoterId: "promoter", title: "Past show", description: "Live",
  startsAt: "2000-01-01T19:00:00Z", location: "London",
  ticketPricePence: 0, capacity: 100, status: "completed", venueId: "venue", slots: [],
};
const booking = {
  id: "booking", application_id: "application", event_id: "event", event_title: "Past show",
  slot_id: "slot", slot_title: "Opening", promoter_id: "promoter", band_id: "band",
  band_name: "The Band", starts_at: event.startsAt, financial_terms: { type: "no_guarantee" },
  confirmed_at: "2000-01-01T10:00:00Z", event: { accepted_event_venues: [{ venue_id: "venue" }] },
};
const review = {
  id: "review", booking_id: "booking", event_id: "event", reviewer_id: "band", reviewee_id: "promoter",
  reliability: 5, communication: 5, professionalism: 5, payment_reliability: 5,
  organisation: 5, fairness: 5, feedback: "Good", created_at: "2000-01-02T10:00:00Z",
};

function clientFor(handler: (query: string, variables?: Record<string, unknown>) => Promise<unknown>): HasuraClient {
  return { request: async <T,>(query: string, variables?: Record<string, unknown>) =>
    await handler(query, variables) as T };
}
function response(query: string) {
  if (query.includes("ConfirmedBookings")) return { confirmed_bookings: [booking] };
  if (query.includes("SubmittedReviews")) return { reviews: [] };
  throw new Error("Unexpected request.");
}
function mount(account: LocalAccount, client: HasuraClient, events = [event]) {
  return render(<SharedReviews account={account} client={client} events={events} profiles={[]} />);
}

describe("SharedReviews", () => {
  it("offers a single promoter–venue review without any band bookings", async () => {
    const client = clientFor(async (query) => query.includes("ConfirmedBookings")
      ? { confirmed_bookings: [] } : response(query));
    const page = mount(promoter, client);
    expect(await screen.findAllByRole("form", { name: "Review venue" })).toHaveLength(1);
    page.rerender(<SharedReviews account={venue} client={client} events={[event]} profiles={[]} />);
    expect(await screen.findByRole("form", { name: "Review promoter" })).toBeInTheDocument();
  });

  it("submits a venue-only review and refreshes the event review list", async () => {
    const user = userEvent.setup();
    let submitted = false;
    const client = clientFor(async (query, variables) => {
      if (query.includes("submit_venue_review")) {
        expect(variables?.args).toMatchObject({ requested_event_id: event.id, requested_reviewee_id: "venue" });
        submitted = true;
        return { submit_venue_review: [{ id: "venue-review" }] };
      }
      if (query.includes("SubmittedReviews")) return { reviews: submitted
        ? [{ ...review, booking_id: null, reviewer_id: "promoter", reviewee_id: "venue" }] : [] };
      if (query.includes("ConfirmedBookings")) return { confirmed_bookings: [] };
      return response(query);
    });
    mount(promoter, client);
    const form = await screen.findByRole("form", { name: "Review venue" });
    for (const label of ["Reliability", "Communication", "Professionalism", "Payment reliability", "Organisation", "Fairness"]) {
      await user.selectOptions(within(form).getByLabelText(label), "5");
    }
    await user.type(within(form).getByLabelText("Written feedback"), "Good");
    await user.click(within(form).getByRole("button", { name: /submit review/i }));
    expect(await screen.findByText("Review submitted.")).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Review venue" })).not.toBeInTheDocument();
  });

  it("hides an event review already submitted through a band booking", async () => {
    const client = clientFor(async (query) => query.includes("SubmittedReviews")
      ? { reviews: [{ ...review, reviewer_id: "promoter", reviewee_id: "venue" }] } : response(query));
    mount(promoter, client);
    expect(await screen.findByRole("form", { name: "Review The Band" })).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Review venue" })).not.toBeInTheDocument();
  });

  it("shows only one venue review when an event has multiple band bookings", async () => {
    const client = clientFor(async (query) => query.includes("ConfirmedBookings")
      ? { confirmed_bookings: [booking, { ...booking, id: "booking-2", band_id: "band-2",
        band_name: "Another Band", application_id: "application-2", slot_id: "slot-2" }] }
      : response(query));
    mount(promoter, client);
    expect(await screen.findAllByRole("form", { name: "Review venue" })).toHaveLength(1);
    expect(screen.getByRole("form", { name: "Review The Band" })).toBeInTheDocument();
    expect(screen.getByRole("form", { name: "Review Another Band" })).toBeInTheDocument();
  });

  it.each([
    [band, "promoter", "venue"],
    [promoter, "The Band", "venue"],
    [venue, "The Band", "promoter"],
  ])("offers reciprocal reviews for completed bookings to $accountType participants", async (account, first, second) => {
    mount(account, clientFor(async (query) => response(query)));
    expect(await screen.findByRole("form", { name: `Review ${first}` })).toBeInTheDocument();
    expect(screen.getByRole("form", { name: `Review ${second}` })).toBeInTheDocument();
  });

  it("omits already submitted reviews", async () => {
    mount(band, clientFor(async (query) => query.includes("SubmittedReviews")
      ? { reviews: [review] } : response(query)));
    expect(await screen.findByRole("form", { name: "Review venue" })).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Review promoter" })).not.toBeInTheDocument();
  });

  it.each([
    { ...event, status: "open" as const },
    { ...event, startsAt: "2100-01-01T10:00:00Z" },
  ])("does not offer reviews before an event is completed and past", async (notCompleted) => {
    mount(band, clientFor(async (query) => response(query)), [notCompleted]);
    expect(await screen.findByText("No eligible reviews to submit.")).toBeInTheDocument();
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
  });

  it("surfaces missing event details rather than offering a review", async () => {
    mount(band, clientFor(async (query) => response(query)), []);
    expect(await screen.findByRole("alert")).toHaveTextContent("Event details unavailable");
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
  });

  it("reports inconsistent booking details instead of silently omitting reviews", async () => {
    mount(band, clientFor(async (query) => response(query)), [{ ...event, venueId: undefined }]);
    expect(await screen.findByRole("alert")).toHaveTextContent("Event details inconsistent");
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
  });

  it("reports failed reads and retries without using local reviews", async () => {
    const user = userEvent.setup();
    let fail = true;
    const client = clientFor(async (query) => {
      if (fail) throw new Error("Backend unavailable.");
      return response(query);
    });
    mount(band, client);
    expect(await screen.findByRole("alert")).toHaveTextContent("Backend unavailable.");
    fail = false;
    await user.click(screen.getByRole("button", { name: "Retry reviews" }));
    expect(await screen.findByRole("form", { name: "Review promoter" })).toBeInTheDocument();
  });

  it("submits a review and reloads the submitted list", async () => {
    const user = userEvent.setup();
    let submitted = false;
    const client = clientFor(async (query) => {
      if (query.includes("submit_review")) { submitted = true; return { submit_review: [{ id: "review" }] }; }
      if (query.includes("SubmittedReviews")) return { reviews: submitted ? [review] : [] };
      return response(query);
    });
    mount(band, client);
    const form = await screen.findByRole("form", { name: "Review promoter" });
    for (const label of ["Reliability", "Communication", "Professionalism", "Payment reliability", "Organisation", "Fairness"]) {
      await user.selectOptions(within(form).getByLabelText(label), "5");
    }
    await user.type(within(form).getByLabelText("Written feedback"), "Good");
    await user.click(within(form).getByRole("button", { name: /submit review/i }));
    expect(await screen.findByText(/review submitted/i)).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Review promoter" })).not.toBeInTheDocument();
  });

  it("reports uncertain writes and refreshes instead of assuming failure", async () => {
    const user = userEvent.setup();
    const client = clientFor(async (query) => {
      if (query.includes("submit_review")) throw new Error("Network error.");
      return response(query);
    });
    mount(band, client);
    const form = await screen.findByRole("form", { name: "Review promoter" });
    for (const label of ["Reliability", "Communication", "Professionalism", "Payment reliability", "Organisation", "Fairness"]) {
      await user.selectOptions(within(form).getByLabelText(label), "5");
    }
    await user.type(within(form).getByLabelText("Written feedback"), "Good");
    await user.click(within(form).getByRole("button", { name: /submit review/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/may have succeeded/i);
  });

  it("does not display stale booking data after identity changes", async () => {
    let resolve: (value: unknown) => void = () => {};
    const first = clientFor((query) => query.includes("ConfirmedBookings")
      ? new Promise((finish) => { resolve = finish; }) : Promise.resolve(response(query)));
    const next = clientFor(async (query) => query.includes("ConfirmedBookings")
      ? { confirmed_bookings: [] } : response(query));
    const page = mount(band, first);
    page.rerender(<SharedReviews account={venue} client={next} events={[event]} profiles={[]} />);
    expect(await screen.findByRole("form", { name: "Review promoter" })).toBeInTheDocument();
    await act(async () => resolve({ confirmed_bookings: [booking] }));
    expect(screen.queryByRole("form", { name: "Review The Band" })).not.toBeInTheDocument();
  });

  it("ignores an earlier mutation after switching away and back to the same account", async () => {
    const user = userEvent.setup();
    let finish: (value: unknown) => void = () => {};
    const client = clientFor((query) => query.includes("submit_review")
      ? new Promise((resolve) => { finish = resolve; })
      : Promise.resolve(response(query)));
    const page = mount(band, client);
    const form = await screen.findByRole("form", { name: "Review promoter" });
    for (const label of ["Reliability", "Communication", "Professionalism", "Payment reliability", "Organisation", "Fairness"]) {
      await user.selectOptions(within(form).getByLabelText(label), "5");
    }
    await user.type(within(form).getByLabelText("Written feedback"), "Good");
    await user.click(within(form).getByRole("button", { name: /submit review/i }));
    page.rerender(<SharedReviews account={venue} client={client} events={[event]} profiles={[]} />);
    await screen.findByRole("form", { name: "Review The Band" });
    page.rerender(<SharedReviews account={band} client={client} events={[event]} profiles={[]} />);
    await screen.findByRole("form", { name: "Review promoter" });
    await act(async () => finish({ submit_review: [{ id: "review" }] }));
    expect(screen.queryByText("Review submitted.")).not.toBeInTheDocument();
  });
});
