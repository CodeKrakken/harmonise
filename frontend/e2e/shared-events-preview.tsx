import { createRoot } from "react-dom/client";

import { createHasuraClient } from "../../backend/hasura/hasuraClient";
import { SharedEventsPage } from "../components/SharedEventsPage/SharedEventsPage";

const root = document.getElementById("root");

if (!root) {
  throw new Error("Missing test root.");
}

const client = createHasuraClient({
  endpoint: "/__shared-test-graphql",
  getAccessToken: async () => null,
  allowAnonymous: true,
});

createRoot(root).render(<SharedEventsPage client={client} />);
