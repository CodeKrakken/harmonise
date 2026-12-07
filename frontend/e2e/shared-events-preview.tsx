import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import { createHasuraClient } from "../../backend/hasura/hasuraClient";
import { sampleProfiles } from "../../shared.data";
import { SharedEventsPage } from "../components/SharedEventsPage/SharedEventsPage";
import { SharedDashboard } from "../components/SharedDashboard/SharedDashboard";
import { SharedReputation } from "../components/SharedReputation/SharedReputation";
import { SharedEventHistory } from "../components/SharedEventHistory/SharedEventHistory";

const root = document.getElementById("root");

if (!root) {
  throw new Error("Missing test root.");
}

const mode = new URLSearchParams(location.search).get("writes");
const search = new URLSearchParams(location.search);
const dashboardAccountType = (["band", "promoter", "venue"] as const)
  .find((type) => type === search.get("dashboard"));
const profileId = search.get("profile");
const writesEnabled = mode === "true" || mode === "band" ||
  mode === "promoter" || mode === "venue" || mode === "guest";
const authenticated = (writesEnabled && mode !== "guest") || Boolean(dashboardAccountType);
const client = createHasuraClient({
  endpoint: "/__shared-test-graphql",
  getAccessToken: async () => authenticated ? `${dashboardAccountType ?? mode}-token` : null,
  allowAnonymous: !authenticated,
});

createRoot(root).render(
  profileId ? (
    <>
      <SharedReputation client={client} profileId={profileId} profiles={sampleProfiles} />
      <SharedEventHistory client={client} profileId={profileId} />
    </>
  ) : dashboardAccountType ? (
    <BrowserRouter>
      <SharedDashboard client={client} account={{
        id: dashboardAccountType,
        username: `Test ${dashboardAccountType}`,
        email: `${dashboardAccountType}@example.test`,
        accountType: dashboardAccountType,
      }} reviewsEnabled ticketsEnabled={dashboardAccountType === "promoter"} />
    </BrowserRouter>
  ) : <SharedEventsPage
    client={client}
    writesEnabled={writesEnabled}
    venueBookingsEnabled={mode === "promoter" || mode === "venue"}
    reviewsEnabled={authenticated}
    ticketsEnabled={new URLSearchParams(location.search).get("tickets") === "true"}
    profiles={sampleProfiles}
    currentAccount={mode === "band" ? {
      id: "band",
      username: "Test band",
      email: "band@example.test",
      accountType: "band",
    } : mode === "venue" ? {
      id: sampleProfiles[2].id,
      username: sampleProfiles[2].name,
      email: "venue@example.test",
      accountType: "venue",
    } : writesEnabled && mode !== "guest" ? {
      id: "promoter",
      username: "Test promoter",
      email: "promoter@example.test",
      accountType: "promoter",
    } : undefined}
  />,
);
