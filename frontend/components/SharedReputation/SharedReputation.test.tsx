import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { HasuraClient } from "../../../backend/hasura/hasuraClient";
import { SharedReputation } from "./SharedReputation";

const row = {
  id: "review", booking_id: "booking", event_id: "event", reviewer_id: "band", reviewee_id: "promoter",
  reliability: 5, communication: 4, professionalism: 3, payment_reliability: 2,
  organisation: 1, fairness: 5, feedback: "Great show.", created_at: "2020-01-01T10:00:00Z",
};
function clientFor(handler: (query: string) => Promise<unknown>): HasuraClient {
  return { request: async <T,>(query: string) => await handler(query) as T };
}
function response(query: string) {
  if (query.includes("ReviewReputation")) return {
    review_reputation: [{ profile_id: "promoter", review_count: 1, average: 3.3 }],
  };
  if (query.includes("ProfileReviews")) return { reviews: [row] };
  throw new Error("Unexpected request.");
}

describe("SharedReputation", () => {
  it("shows calculated reputation and public feedback without local data", async () => {
    localStorage.setItem("live-music-reviews", "local only");
    render(<SharedReputation profileId="promoter" client={clientFor(async (query) => response(query))} />);
    expect(await screen.findByText("3.3 from 1 review")).toBeInTheDocument();
    expect(screen.getByText("Great show.")).toBeInTheDocument();
    expect(screen.getByText("Reviewed by band")).toBeInTheDocument();
    expect(screen.getByText("4 out of 5")).toBeInTheDocument();
    expect(screen.queryByText("local only")).not.toBeInTheDocument();
    localStorage.removeItem("live-music-reviews");
  });

  it("shows an empty reputation when there are no reviews", async () => {
    render(<SharedReputation profileId="promoter" client={clientFor(async (query) =>
      query.includes("ReviewReputation") ? { review_reputation: [] } : { reviews: [] })} />);
    expect(await screen.findByText("Not yet reviewed")).toBeInTheDocument();
  });

  it("surfaces and retries backend failures", async () => {
    const user = userEvent.setup();
    let failed = false;
    render(<SharedReputation profileId="promoter" client={clientFor(async (query) => {
      if (!failed) { failed = true; throw new Error("Backend unavailable."); }
      return response(query);
    })} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Backend unavailable.");
    await user.click(screen.getByRole("button", { name: "Retry reputation" }));
    expect(await screen.findByText("3.3 from 1 review")).toBeInTheDocument();
  });

  it("does not display stale profile data after a profile change", async () => {
    let resolve: (value: unknown) => void = () => {};
    const first = clientFor((query) => query.includes("ProfileReviews")
      ? new Promise((finish) => { resolve = finish; }) : Promise.resolve(response(query)));
    const next = clientFor(async (query) =>
      query.includes("ReviewReputation") ? { review_reputation: [] } : { reviews: [] });
    const page = render(<SharedReputation profileId="promoter" client={first} />);
    page.rerender(<SharedReputation profileId="other" client={next} />);
    expect(await screen.findByText("Not yet reviewed")).toBeInTheDocument();
    await act(async () => resolve({ reviews: [row] }));
    expect(screen.queryByText("Great show.")).not.toBeInTheDocument();
  });
});
