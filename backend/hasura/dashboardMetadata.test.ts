// @vitest-environment node
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const tablesPath = "hasura/metadata/databases/default/tables";

async function metadata(table: string): Promise<string> {
  return readFile(`${tablesPath}/public_${table}.yaml`, "utf8");
}

describe("active Hasura dashboard read permissions", () => {
  it("limits event applications, bookings and venue requests to participants", async () => {
    const [applications, bookings, venueRequests] = await Promise.all([
      metadata("gig_applications"),
      metadata("confirmed_bookings"),
      metadata("venue_booking_requests"),
    ]);

    expect(applications).toContain("band_id:");
    expect(applications).toContain("promoter_id:");
    expect(applications).toContain("X-Hasura-User-Id");
    expect(bookings).toContain("band_id:");
    expect(bookings).toContain("promoter_id:");
    expect(bookings).toContain("accepted_event_venues:");
    expect(bookings).toContain("X-Hasura-User-Id");
    expect(venueRequests).toContain("venue_id:");
    expect(venueRequests).toContain("promoter_id:");
    expect(venueRequests).toContain("X-Hasura-User-Id");

    for (const table of [applications, bookings, venueRequests]) {
      expect(table).not.toMatch(/^\s+(insert|update|delete)_permissions:/m);
    }
  });

  it("exposes only public dashboard projections for availability, reputation and tickets", async () => {
    const [availability, ticketTypes, ticketAvailability, reviews, reputation] =
      await Promise.all([
        metadata("venue_availability"),
        metadata("ticket_types"),
        metadata("ticket_availability"),
        metadata("reviews"),
        metadata("review_reputation"),
      ]);

    expect(availability).toContain("- venue_id");
    expect(availability).toContain("- calendar_enabled");
    expect(availability).toContain("- available_dates");
    expect(ticketTypes).toContain("event:");
    expect(ticketTypes).toContain("status:");
    expect(ticketAvailability).toContain("- reserved_quantity");
    expect(ticketAvailability).toContain("- remaining");
    expect(ticketAvailability).not.toContain("attendee_email");
    expect(ticketAvailability).not.toContain("attendee_name");
    expect(reviews).toContain("- role: anonymous");
    expect(reputation).toContain("- role: anonymous");
  });
});
