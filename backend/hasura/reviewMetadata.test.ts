// @vitest-environment node
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";

it("drafts public review reads and session-injected submissions without direct writes", async () => {
  const metadata: unknown = JSON.parse(await readFile(
    "hasura/drafts/004_reviews/metadata.json", "utf8",
  ));
  expect(metadata).toEqual({
    tables: [
      {
        table: { schema: "public", name: "reviews" },
        select_permissions: [
          { role: "anonymous", permission: {
            columns: [
              "id", "booking_id", "event_id", "reviewer_id", "reviewee_id",
              "reliability", "communication", "professionalism",
              "payment_reliability", "organisation", "fairness",
              "feedback", "created_at",
            ],
            filter: {},
          } },
          { role: "user", permission: {
            columns: [
              "id", "booking_id", "event_id", "reviewer_id", "reviewee_id",
              "reliability", "communication", "professionalism",
              "payment_reliability", "organisation", "fairness",
              "feedback", "created_at",
            ],
            filter: {},
          } },
        ],
      },
      {
        table: { schema: "public", name: "review_reputation" },
        select_permissions: [
          { role: "anonymous", permission: {
            columns: ["profile_id", "review_count", "average"], filter: {},
          } },
          { role: "user", permission: {
            columns: ["profile_id", "review_count", "average"], filter: {},
          } },
        ],
      },
    ],
    functions: [{
      function: { schema: "public", name: "submit_review" },
      configuration: { exposed_as: "mutation", session_argument: "hasura_session" },
      permissions: [{ role: "user" }],
    }, {
      function: { schema: "public", name: "submit_venue_review" },
      configuration: { exposed_as: "mutation", session_argument: "hasura_session" },
      permissions: [{ role: "user" }],
    }],
  });
});
