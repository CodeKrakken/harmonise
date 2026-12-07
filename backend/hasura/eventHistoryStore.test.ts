import { describe, expect, it, vi } from "vitest";
import type { HasuraClient } from "./hasuraClient";
import { createSharedEventHistoryStore } from "./eventHistoryStore";

const row = { profile_id: "band", event_id: "event", title: "Past show", starts_at: "2020-01-01T10:00:00Z" };
function clientFor(response: unknown) {
  const request = vi.fn(async (_query: string, _variables?: Record<string, unknown>) => response);
  const client: HasuraClient = {
    request: async <T,>(query: string, variables?: Record<string, unknown>) =>
      await request(query, variables) as T,
  };
  return { client, request };
}
describe("shared event history store", () => {
  it("reads completed events for a profile", async () => {
    const { client, request } = clientFor({ completed_event_history: [row] });
    await expect(createSharedEventHistoryStore(client).getForProfile("band"))
      .resolves.toEqual([{ id: "event", name: "Past show", date: "2020-01-01T10:00:00Z" }]);
    expect(request.mock.calls[0][1]).toEqual({ profileId: "band" });
  });
  it("rejects malformed, unrelated or duplicate history data", async () => {
    for (const response of [
      null, { completed_event_history: null }, { completed_event_history: [null] },
      { completed_event_history: [{ ...row, profile_id: "other" }] },
      { completed_event_history: [{ ...row, title: "" }] },
      { completed_event_history: [{ ...row, starts_at: "invalid" }] },
      { completed_event_history: [row, row] },
    ]) await expect(createSharedEventHistoryStore(clientFor(response).client).getForProfile("band"))
      .rejects.toThrow("invalid event history");
  });
});
