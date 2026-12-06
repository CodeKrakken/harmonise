// @vitest-environment node
import { readFile } from "node:fs/promises";
import {
  beforeAll,
  describe,
  expect,
  it,
} from "vitest";

type Permission = {
  role: string;
  permission: {
    columns: string[];
    filter: object;
  };
};

type Relationship = {
  name: string;
  using: object;
};

type Table = {
  table: { schema: string; name: string };
  select_permissions: Permission[];
  object_relationships?: Relationship[];
  array_relationships?: Relationship[];
  insert_permissions?: unknown[];
  update_permissions?: unknown[];
  delete_permissions?: unknown[];
};

type Metadata = {
  tables: Table[];
  functions: {
    function: { schema: string; name: string };
    configuration: {
      exposed_as: string;
      session_argument: string;
    };
    permissions: { role: string }[];
  }[];
};

let metadata: Metadata;

function table(name: string): Table {
  const found = metadata.tables.find(
    (entry) => entry.table.name === name,
  );
  expect(found, `Missing table ${name}`).toBeDefined();
  return found!;
}

function permission(name: string, role: string) {
  return table(name).select_permissions.find(
    (entry) => entry.role === role,
  )?.permission;
}

describe("draft booking Hasura metadata", () => {
  beforeAll(async () => {
    const data = await readFile(
      "hasura/drafts/003_events_and_bookings/metadata.json",
      "utf8",
    );
    metadata = JSON.parse(data) as Metadata;
  });

  it("tracks the relationships used by booking reads", () => {
    expect(table("events").array_relationships).toEqual([
      {
        name: "performance_slots",
        using: {
          foreign_key_constraint_on: {
            table: { schema: "public", name: "performance_slots" },
            column: "event_id",
          },
        },
      },
      {
        name: "accepted_event_venues",
        using: {
          manual_configuration: {
            remote_table: {
              schema: "public",
              name: "accepted_event_venues",
            },
            column_mapping: { id: "event_id" },
          },
        },
      },
    ]);
    expect(table("gig_applications").array_relationships).toEqual([{
      name: "confirmed_bookings",
      using: {
        foreign_key_constraint_on: {
          table: { schema: "public", name: "confirmed_bookings" },
          column: "application_id",
        },
      },
    }]);
    for (const name of [
      "performance_slots",
      "gig_applications",
      "confirmed_bookings",
    ]) {
      expect(table(name).object_relationships).toContainEqual({
        name: "event",
        using: { foreign_key_constraint_on: "event_id" },
      });
    }
    expect(table("venue_booking_requests").object_relationships)
      .toContainEqual({
        name: "event",
        using: {
          manual_configuration: {
            remote_table: { schema: "public", name: "events" },
            column_mapping: { event_id: "id" },
          },
        },
      });
  });

  it("limits event and slot reads to published events or their owner", () => {
    const published = { status: { _neq: "draft" } };
    const owner = { promoter_id: { _eq: "X-Hasura-User-Id" } };
    expect(permission("events", "anonymous")?.filter).toEqual(published);
    expect(permission("events", "user")?.filter).toEqual({
      _or: [published, owner],
    });
    expect(permission("performance_slots", "anonymous")?.filter)
      .toEqual({ event: published });
    expect(permission("performance_slots", "user")?.filter)
      .toEqual({ event: { _or: [published, owner] } });
  });

  it("keeps applications, bookings and venue requests participant-only", () => {
    const me = { _eq: "X-Hasura-User-Id" };
    expect(permission("gig_applications", "user")?.filter).toEqual({
      _or: [
        { band_id: me },
        { event: { promoter_id: me } },
      ],
    });
    expect(permission("confirmed_bookings", "user")?.filter).toEqual({
      _or: [
        { band_id: me },
        { promoter_id: me },
        { event: { accepted_event_venues: { venue_id: me } } },
      ],
    });
    expect(permission("venue_booking_requests", "user")?.filter).toEqual({
      _or: [
        { venue_id: me },
        { event: { promoter_id: me } },
      ],
    });
    for (const name of [
      "gig_applications",
      "confirmed_bookings",
      "venue_booking_requests",
    ]) {
      expect(table(name).select_permissions.map((item) => item.role))
        .toEqual(["user"]);
    }
    expect(permission("gig_applications", "user")?.columns)
      .not.toContain("offered_terms");
  });

  it("exposes only the public venue projection and published calendars", () => {
    for (const role of ["anonymous", "user"]) {
      expect(permission("accepted_event_venues", role)).toEqual({
        columns: ["event_id", "venue_id"],
        filter: {},
      });
      expect(permission("venue_availability", role)).toEqual({
        columns: ["venue_id", "calendar_enabled", "available_dates"],
        filter: {},
      });
    }
  });

  it("allows the adapter fields without exposing additional private columns", () => {
    const fields = {
      events: [
        "id", "promoter_id", "title", "description", "starts_at",
        "location", "ticket_price_pence", "capacity", "status",
      ],
      performance_slots: [
        "id", "title", "genre", "start_time", "duration_minutes",
        "financial_terms", "status",
      ],
      gig_applications: [
        "id", "event_id", "slot_id", "band_id", "band_name",
        "message", "status", "created_at", "invited_at", "responded_at",
      ],
      confirmed_bookings: [
        "id", "application_id", "event_id", "event_title", "slot_id",
        "slot_title", "promoter_id", "band_id", "band_name",
        "starts_at", "financial_terms", "confirmed_at",
      ],
      venue_booking_requests: [
        "id", "event_id", "event_title", "venue_id", "promoter_name",
        "status", "requested_at", "responded_at",
      ],
    };
    for (const [name, columns] of Object.entries(fields)) {
      expect(permission(name, "user")?.columns).toEqual(columns);
    }
    for (const name of ["events", "performance_slots"] as const) {
      expect(permission(name, "anonymous")?.columns).toEqual(fields[name]);
    }
  });

  it("forbids direct writes and injects sessions into user-only mutations", () => {
    expect(metadata.tables.map((entry) => entry.table.name).sort())
      .toEqual([
        "accepted_event_venues",
        "confirmed_bookings",
        "events",
        "gig_applications",
        "performance_slots",
        "venue_availability",
        "venue_booking_requests",
      ]);
    for (const entry of metadata.tables) {
      expect(entry.table.schema).toBe("public");
      expect(entry.insert_permissions).toBeUndefined();
      expect(entry.update_permissions).toBeUndefined();
      expect(entry.delete_permissions).toBeUndefined();
    }
    expect(metadata.functions.map((entry) => entry.function.name).sort())
      .toEqual([
        "apply_to_slot",
        "complete_event",
        "decline_applications",
        "edit_event",
        "invite_application",
        "publish_event",
        "request_venue",
        "respond_to_invitation",
        "respond_to_venue_request",
        "save_venue_availability",
      ]);
    for (const entry of metadata.functions) {
      expect(entry.function.schema).toBe("public");
      expect(entry.configuration).toEqual({
        exposed_as: "mutation",
        session_argument: "hasura_session",
      });
      expect(entry.permissions).toEqual([{ role: "user" }]);
    }
  });
});
