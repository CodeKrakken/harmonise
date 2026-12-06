import { isObject } from "../../shared.functions";
import type { CompletedEvent } from "../../shared.types";
import type { HasuraClient } from "./hasuraClient";

function createSharedEventHistoryStore(client: HasuraClient) {
  async function getForProfile(profileId: string): Promise<CompletedEvent[]> {
    const response = await client.request<unknown>(`
      query CompletedEventHistory($profileId: String!) {
        completed_event_history(where: {profile_id: {_eq: $profileId}}, order_by: {starts_at: desc}) {
          profile_id event_id title starts_at
        }
      }
    `, { profileId });
    const invalid = "Hasura returned invalid event history.";
    if (!isObject(response) || !Array.isArray(response.completed_event_history)) {
      throw new Error(invalid);
    }
    const ids = new Set<string>();
    return response.completed_event_history.map((row: unknown) => {
      if (!isObject(row) || row.profile_id !== profileId ||
        typeof row.event_id !== "string" || !row.event_id.trim() ||
        typeof row.title !== "string" || !row.title.trim() ||
        typeof row.starts_at !== "string" || !Number.isFinite(Date.parse(row.starts_at)) ||
        ids.has(row.event_id)) {
        throw new Error(invalid);
      }
      ids.add(row.event_id);
      return { id: row.event_id, name: row.title, date: row.starts_at };
    });
  }
  return { getForProfile };
}
export { createSharedEventHistoryStore };
