import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { HasuraClient } from "../../../backend/hasura/hasuraClient";
import { SharedEventHistory } from "./SharedEventHistory";

const row = { profile_id: "band", event_id: "event", title: "Past show", starts_at: "2020-01-01T10:00:00Z" };
function clientFor(handler: () => Promise<unknown>): HasuraClient {
  return { request: async <T,>() => await handler() as T };
}
describe("SharedEventHistory", () => {
  it("shows completed shared events", async () => {
    render(<SharedEventHistory profileId="band" client={clientFor(async () => ({ completed_event_history: [row] }))} />);
    expect(await screen.findByText(/Past show/)).toBeInTheDocument();
  });
  it("surfaces and retries backend failures", async () => {
    const user = userEvent.setup();
    let failed = false;
    render(<SharedEventHistory profileId="band" client={clientFor(async () => {
      if (!failed) { failed = true; throw new Error("Backend unavailable."); }
      return { completed_event_history: [] };
    })} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Backend unavailable.");
    await user.click(screen.getByRole("button", { name: "Retry event history" }));
    expect(await screen.findByText("No completed events yet.")).toBeInTheDocument();
  });
  it("does not display stale history after a profile change", async () => {
    let resolve: (value: unknown) => void = () => {};
    const first = clientFor(() => new Promise((finish) => { resolve = finish; }));
    const next = clientFor(async () => ({ completed_event_history: [] }));
    const page = render(<SharedEventHistory profileId="band" client={first} />);
    page.rerender(<SharedEventHistory profileId="other" client={next} />);
    expect(await screen.findByText("No completed events yet.")).toBeInTheDocument();
    await act(async () => resolve({ completed_event_history: [row] }));
    expect(screen.queryByText(/Past show/)).not.toBeInTheDocument();
  });
  it("reports a non-Error failure without presenting an empty history", async () => {
    render(<SharedEventHistory profileId="band" client={clientFor(async () => { throw "offline"; })} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load event history.");
    expect(screen.queryByText("No completed events yet.")).not.toBeInTheDocument();
  });
  it("ignores a failed request for a previous profile", async () => {
    let reject: (reason: unknown) => void = () => {};
    const first = clientFor(() => new Promise((_, fail) => { reject = fail; }));
    const next = clientFor(async () => ({ completed_event_history: [] }));
    const page = render(<SharedEventHistory profileId="band" client={first} />);
    page.rerender(<SharedEventHistory profileId="other" client={next} />);
    expect(await screen.findByText("No completed events yet.")).toBeInTheDocument();
    await act(async () => reject(new Error("Old history unavailable.")));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
