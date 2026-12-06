// @vitest-environment node
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const metadataPath = "hasura/metadata/databases/default";

describe("active venue booking Hasura metadata", () => {
  it("tracks availability, venue requests and accepted venues", async () => {
    const tables = await readFile(`${metadataPath}/tables/tables.yaml`, "utf8");
    const availability = await readFile(
      `${metadataPath}/tables/public_venue_availability.yaml`,
      "utf8",
    );
    const requests = await readFile(
      `${metadataPath}/tables/public_venue_booking_requests.yaml`,
      "utf8",
    );
    const accepted = await readFile(
      `${metadataPath}/tables/public_accepted_event_venues.yaml`,
      "utf8",
    );
    const events = await readFile(
      `${metadataPath}/tables/public_events.yaml`,
      "utf8",
    );

    expect(tables).toContain("!include public_venue_availability.yaml");
    expect(tables).toContain("!include public_venue_booking_requests.yaml");
    expect(tables).toContain("!include public_accepted_event_venues.yaml");
    expect(availability).toContain("name: venue_availability");
    expect(availability).toContain("- role: anonymous");
    expect(availability).toContain("- role: user");
    expect(availability).not.toMatch(/^\s+(insert|update|delete)_permissions:/m);
    expect(requests).toContain("name: venue_booking_requests");
    expect(requests).toContain("name: event");
    expect(requests).toContain("venue_id:");
    expect(requests).toContain("promoter_id:");
    expect(requests).toContain("X-Hasura-User-Id");
    expect(requests).toContain("- role: user");
    expect(requests).not.toContain("- role: anonymous");
    expect(requests).not.toMatch(/^\s+(insert|update|delete)_permissions:/m);
    expect(accepted).toContain("name: accepted_event_venues");
    expect(accepted).toContain("- role: anonymous");
    expect(events).toContain("name: accepted_event_venues");
    expect(events).toContain("id: event_id");
  });

  it("exposes session-authorized venue state transitions only", async () => {
    const functions = await readFile(
      `${metadataPath}/functions/functions.yaml`,
      "utf8",
    );
    const entries = await Promise.all([
      "save_venue_availability",
      "request_venue",
      "respond_to_venue_request",
    ].map((name) =>
      readFile(`${metadataPath}/functions/public_${name}.yaml`, "utf8"),
    ));

    for (const [index, name] of [
      "save_venue_availability",
      "request_venue",
      "respond_to_venue_request",
    ].entries()) {
      expect(functions).toContain(`!include public_${name}.yaml`);
      expect(entries[index]).toContain(`name: ${name}`);
      expect(entries[index]).toContain("session_argument: hasura_session");
      expect(entries[index]).toContain("- role: user");
    }
  });
});
