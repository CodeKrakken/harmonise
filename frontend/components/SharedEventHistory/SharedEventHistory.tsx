import { useEffect, useState } from "react";
import { createSharedEventHistoryStore } from "../../../backend/hasura/eventHistoryStore";
import type { HasuraClient } from "../../../backend/hasura/hasuraClient";
import { formatLondonEventTime } from "../../../shared.functions";
import type { CompletedEvent } from "../../../shared.types";

type State = { status: "loading" } |
  { status: "error"; client: HasuraClient; profileId: string; message: string } |
  { status: "loaded"; client: HasuraClient; profileId: string; events: CompletedEvent[] };

function SharedEventHistory({ client, profileId }: { client: HasuraClient; profileId: string }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setState({ status: "loading" });
    void createSharedEventHistoryStore(client).getForProfile(profileId).then((events) => {
      if (active) setState({ status: "loaded", client, profileId, events });
    }).catch((cause: unknown) => {
      if (active) setState({ status: "error", client, profileId,
        message: cause instanceof Error ? cause.message : "Could not load event history." });
    });
    return () => { active = false; };
  }, [client, profileId, attempt]);
  if (state.status === "loading" || state.client !== client || state.profileId !== profileId) {
    return <p role="status">Loading shared event history…</p>;
  }
  if (state.status === "error") return <section>
    <p role="alert">{state.message}</p>
    <button type="button" onClick={() => setAttempt((previous) => previous + 1)}>Retry event history</button>
  </section>;
  return <section aria-label="Completed event history">
    <h3>Completed events</h3>
    {state.events.length === 0 ? <p>No completed events yet.</p> :
      <ul>{state.events.map((event) => <li key={event.id}>
        {event.name} · {formatLondonEventTime(event.date)}
      </li>)}</ul>}
  </section>;
}
export { SharedEventHistory };
