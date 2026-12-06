// @vitest-environment node
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";

it("tracks active public review and reputation reads without direct writes", async () => {
  const root = "hasura/metadata/databases/default";
  const [tables, reviews, reputation, history, confirmedBookings, profiles, functions, submit, submitVenue] =
    await Promise.all([
      readFile(`${root}/tables/tables.yaml`, "utf8"),
      readFile(`${root}/tables/public_reviews.yaml`, "utf8"),
      readFile(`${root}/tables/public_review_reputation.yaml`, "utf8"),
      readFile(`${root}/tables/public_completed_event_history.yaml`, "utf8"),
      readFile(`${root}/tables/public_confirmed_bookings.yaml`, "utf8"),
      readFile(`${root}/tables/public_profiles.yaml`, "utf8"),
      readFile(`${root}/functions/functions.yaml`, "utf8"),
      readFile(`${root}/functions/public_submit_review.yaml`, "utf8"),
      readFile(`${root}/functions/public_submit_venue_review.yaml`, "utf8"),
    ]);

  expect(tables).toContain("!include public_reviews.yaml");
  expect(tables).toContain("!include public_review_reputation.yaml");
  expect(tables).toContain("!include public_completed_event_history.yaml");
  expect(reviews).toContain("name: reviews");
  expect(reviews).toContain("reviewer_id");
  expect(reviews).toContain("- role: anonymous");
  expect(reviews).toContain("- role: user");
  const anonymousReviewPermission = reviews.split("- role: user")[0] ?? "";
  expect(anonymousReviewPermission).not.toContain("booking_id");
  expect(reviews.slice(reviews.indexOf("- role: user"))).toContain("booking_id");
  expect(reviews).not.toMatch(/^\s+(insert|update|delete)_permissions:/m);
  expect(reputation).toContain("name: review_reputation");
  expect(reputation).toContain("- role: anonymous");
  expect(reputation).toContain("- role: user");
  expect(reputation).not.toMatch(/^\s+(insert|update|delete)_permissions:/m);
  expect(history).toContain("name: completed_event_history");
  expect(history).toContain("- role: anonymous");
  expect(history).toContain("- role: user");
  expect(history).not.toMatch(/^\s+(insert|update|delete)_permissions:/m);
  expect(confirmedBookings).toContain("accepted_event_venues:");
  expect(confirmedBookings).toContain("_eq: X-Hasura-User-Id");
  const updatePermissions = profiles.split("update_permissions:")[1] ?? "";
  expect(updatePermissions).not.toContain("reputation_average");
  expect(updatePermissions).not.toContain("review_count");
  expect(updatePermissions).not.toContain("completed_events");

  for (const [name, metadata] of [
    ["submit_review", submit],
    ["submit_venue_review", submitVenue],
  ]) {
    expect(functions).toContain(`!include public_${name}.yaml`);
    expect(metadata).toContain(`name: ${name}`);
    expect(metadata).toContain("session_argument: hasura_session");
    expect(metadata).toContain("- role: user");
  }
});
