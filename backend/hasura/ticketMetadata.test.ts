// @vitest-environment node
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";

type Table = {
  table: { schema: string; name: string };
  object_relationships?: unknown[];
  array_relationships?: unknown[];
  select_permissions: { role: string; permission: { columns: string[]; filter: object } }[];
  insert_permissions?: unknown[];
  update_permissions?: unknown[];
  delete_permissions?: unknown[];
};
type Metadata = {
  tables: Table[];
  functions: { function: { name: string }; configuration: { exposed_as: string; session_argument: string };
    permissions: { role: string }[] }[];
};

it("restricts attendee details to the promoter and explicitly granted participants", async () => {
  const metadata = JSON.parse(await readFile("hasura/drafts/005_ticketing/metadata.json", "utf8")) as Metadata;
  expect(metadata.tables.map((table) => table.table.name)).toEqual([
    "ticket_types", "ticket_reservations", "ticket_reservation_receipts", "ticket_availability", "ticketing_grants",
  ]);
  for (const table of metadata.tables) {
    expect(table.insert_permissions).toBeUndefined();
    expect(table.update_permissions).toBeUndefined();
    expect(table.delete_permissions).toBeUndefined();
  }
  const reservations = metadata.tables[1];
  expect(reservations.object_relationships).toEqual([{
    name: "event", using: { manual_configuration: {
      remote_table: { schema: "public", name: "events" }, column_mapping: { event_id: "id" },
    } },
  }]);
  expect(reservations.select_permissions).toEqual([{
    role: "user", permission: {
      columns: ["id", "event_id", "ticket_type_id", "attendee_name", "attendee_email",
        "quantity", "unit_price_pence", "total_pence", "created_at"],
      filter: { _or: [
        { event: { promoter_id: { _eq: "X-Hasura-User-Id" } } },
        { ticketing_grants: { profile_id: { _eq: "X-Hasura-User-Id" }, active: { _eq: true } } },
      ] },
    },
  }]);
  expect(reservations.array_relationships).toEqual([{
    name: "ticketing_grants", using: { manual_configuration: {
      remote_table: { schema: "public", name: "ticketing_grants" }, column_mapping: { event_id: "event_id" },
    } },
  }]);
  expect(metadata.tables[4].select_permissions).toEqual([{
    role: "user", permission: {
      columns: ["event_id", "profile_id", "active"],
      filter: { _or: [
        { event: { promoter_id: { _eq: "X-Hasura-User-Id" } } },
        { profile_id: { _eq: "X-Hasura-User-Id" } },
      ] },
    },
  }]);
  for (const table of [metadata.tables[2], metadata.tables[3]]) {
    expect(table.select_permissions.map((permission) => permission.role)).toEqual(["anonymous", "user"]);
    for (const permission of table.select_permissions) {
      expect(permission.permission.columns).not.toContain("attendee_name");
      expect(permission.permission.columns).not.toContain("attendee_email");
    }
  }
  for (const permission of metadata.tables[2].select_permissions) {
    expect(permission.permission.columns).toEqual(["id"]);
  }
  expect(metadata.functions).toEqual([
    { function: { schema: "public", name: "create_ticket_type" },
      configuration: { exposed_as: "mutation", session_argument: "hasura_session" },
      permissions: [{ role: "user" }] },
    { function: { schema: "public", name: "reserve_tickets" },
      configuration: { exposed_as: "mutation", session_argument: "hasura_session" },
      permissions: [{ role: "anonymous" }, { role: "user" }] },
    { function: { schema: "public", name: "set_ticketing_access" },
      configuration: { exposed_as: "mutation", session_argument: "hasura_session" },
      permissions: [{ role: "user" }] },
  ]);
});
