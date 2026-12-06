import { useEffect, useState } from "react";
import type { HasuraClient } from "../../../backend/hasura/hasuraClient";
import { createSharedReviewStore } from "../../../backend/hasura/reviewStore";
import type { SharedReview } from "../../../backend/hasura/reviewStore";
import type { Profile, Reputation } from "../../../shared.types";
import { reviewFields } from "../reviewFields";

type Props = {
  client: HasuraClient;
  profileId: string;
  profiles?: Profile[];
  showReviews?: boolean;
};

type State = { status: "loading" } | {
  status: "error"; client: HasuraClient; profileId: string; message: string;
} | {
  status: "loaded"; client: HasuraClient; profileId: string;
  reputation: Reputation; reviews: SharedReview[];
};

function SharedReputation({ client, profileId, profiles = [], showReviews = true }: Props) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setState({ status: "loading" });
    const store = createSharedReviewStore(client);
    void Promise.all([
      store.getReputationFor(profileId),
      showReviews ? store.getForProfile(profileId) : Promise.resolve([]),
    ]).then(([reputation, reviews]) => {
      if (active) setState({ status: "loaded", client, profileId, reputation, reviews });
    }).catch((cause: unknown) => {
      if (active) setState({
        status: "error", client, profileId,
        message: cause instanceof Error ? cause.message : "Could not load reputation.",
      });
    });
    return () => { active = false; };
  }, [client, profileId, showReviews, attempt]);

  if (state.status === "loading" || state.client !== client || state.profileId !== profileId) {
    return <p role="status">Loading shared reputation…</p>;
  }
  if (state.status === "error") {
    return <section><p role="alert">{state.message}</p>
      <button type="button" onClick={() => setAttempt((previous) => previous + 1)}>
        Retry reputation
      </button>
    </section>;
  }
  const { reputation, reviews } = state;
  return <section aria-label="Shared reputation">
    <h3>Reputation</h3>
    <p>{reputation.reviewCount > 0
      ? `${reputation.average.toFixed(1)} from ${reputation.reviewCount} ${reputation.reviewCount === 1 ? "review" : "reviews"}`
      : "Not yet reviewed"}</p>
    {showReviews && reviews.length > 0 && <ul>{reviews.map((review) => <li key={review.id}>
      <p>Reviewed by {profiles.find((profile) => profile.id === review.reviewerId)?.name ?? review.reviewerId}</p>
      <dl>{reviewFields.map(({ key, label }) => <div key={key}>
        <dt>{label}</dt><dd>{review.ratings[key]} out of 5</dd>
      </div>)}</dl>
      <p>{review.feedback}</p>
    </li>)}</ul>}
  </section>;
}

export { SharedReputation };
