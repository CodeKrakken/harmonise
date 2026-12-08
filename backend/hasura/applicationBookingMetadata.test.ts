// @vitest-environment node
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const metadataPath = "hasura/metadata/databases/default";

describe("active application and booking Hasura metadata", () => {
  it("tracks application and booking tables without direct write permissions", async () => {
    const tables = await readFile(`${metadataPath}/tables/tables.yaml`, "utf8");
    const application = await readFile(
      `${metadataPath}/tables/public_gig_applications.yaml`,
      "utf8",
    );
    const booking = await readFile(
      `${metadataPath}/tables/public_confirmed_bookings.yaml`,
      "utf8",
    );

    expect(tables).toContain("!include public_gig_applications.yaml");
    expect(tables).toContain("!include public_confirmed_bookings.yaml");
    expect(application).toContain("name: gig_applications");
    expect(application).toContain("name: confirmed_bookings");
    expect(application).toContain("foreign_key_constraint_on: event_id");
    expect(application).toContain("column: application_id");
    expect(application).toContain("X-Hasura-User-Id");
    expect(application).toContain("band_id:");
    expect(application).toContain("promoter_id:");
    expect(application).not.toContain("offered_terms");
    expect(application).not.toMatch(/^\s+(insert|update|delete)_permissions:/m);
    expect(booking).toContain("name: confirmed_bookings");
    expect(booking).toContain("name: event");
    expect(booking).toContain("X-Hasura-User-Id");
    expect(booking).toContain("band_id:");
    expect(booking).toContain("promoter_id:");
    expect(booking).toContain("accepted_event_venues:");
    expect(booking).toContain("cancelled_venue_id:");
    expect(booking).toContain("- status");
    expect(application).toContain("- status_before_cancellation");
    expect(booking).not.toMatch(/^\s+(insert|update|delete)_permissions:/m);
  });

  it("exposes only the session-authorized application transition functions", async () => {
    const functions = await readFile(
      `${metadataPath}/functions/functions.yaml`,
      "utf8",
    );
    const entries = await Promise.all([
      "apply_to_slot",
      "invite_application",
      "respond_to_invitation",
      "decline_applications",
    ].map((name) =>
      readFile(`${metadataPath}/functions/public_${name}.yaml`, "utf8"),
    ));

    for (const [index, name] of [
      "apply_to_slot",
      "invite_application",
      "respond_to_invitation",
      "decline_applications",
    ].entries()) {
      expect(functions).toContain(`!include public_${name}.yaml`);
      expect(entries[index]).toContain(`name: ${name}`);
      expect(entries[index]).toContain("session_argument: hasura_session");
      expect(entries[index]).toContain("- role: user");
    }
  });
});
