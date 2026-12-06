import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import { createHasuraClient } from "../../backend/hasura/hasuraClient";
import { sampleProfiles } from "../../shared.data";
import { SharedEventsPage } from "../components/SharedEventsPage/SharedEventsPage";
import { SharedDashboard } from "../components/SharedDashboard/SharedDashboard";

const root = document.getElementById("root");

if (!root) {
  throw new Error("Missing test root.");
}

const mode = new URLSearchParams(location.search).get("writes");
const dashboard = new URLSearchParams(location.search).get("dashboard") === "band";
const writesEnabled = mode === "true" || mode === "band" ||
  mode === "promoter" || mode === "venue" || mode === "guest";
const authenticated = (writesEnabled && mode !== "guest") || dashboard;
const client = createHasuraClient({
  endpoint: "/__shared-test-graphql",
  getAccessToken: async () => authenticated ? `${mode}-token` : null,
  allowAnonymous: !authenticated,
});

createRoot(root).render(
  dashboard ? (
    <BrowserRouter>
      <SharedDashboard client={client} account={{
        id: "band", username: "Test band", email: "band@example.test",
        accountType: "band",
      }} />
    </BrowserRouter>
  ) : <SharedEventsPage
    client={client}
    writesEnabled={writesEnabled}
    venueBookingsEnabled={mode === "promoter" || mode === "venue"}
    reviewsEnabled={new URLSearchParams(location.search).get("reviews") === "true"}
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
