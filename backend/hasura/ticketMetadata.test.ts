// @vitest-environment node
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";

it("tracks active ticket metadata with public availability and restricted attendee details", async () => {
  const root = "hasura/metadata/databases/default";
  const [tables, functions, types, grants, reservations, receipts, availability,
    createType, reserve, setAccess] = await Promise.all([
    readFile(`${root}/tables/tables.yaml`, "utf8"),
    readFile(`${root}/functions/functions.yaml`, "utf8"),
    readFile(`${root}/tables/public_ticket_types.yaml`, "utf8"),
    readFile(`${root}/tables/public_ticketing_grants.yaml`, "utf8"),
    readFile(`${root}/tables/public_ticket_reservations.yaml`, "utf8"),
    readFile(`${root}/tables/public_ticket_reservation_receipts.yaml`, "utf8"),
    readFile(`${root}/tables/public_ticket_availability.yaml`, "utf8"),
    readFile(`${root}/functions/public_create_ticket_type.yaml`, "utf8"),
    readFile(`${root}/functions/public_reserve_tickets.yaml`, "utf8"),
    readFile(`${root}/functions/public_set_ticketing_access.yaml`, "utf8"),
  ]);

  for (const name of [
    "ticket_types", "ticketing_grants", "ticket_reservations",
    "ticket_reservation_receipts", "ticket_availability",
  ]) expect(tables).toContain(`!include public_${name}.yaml`);
  expect(types).toContain("name: ticket_types");
  expect(types).toContain("description");
  expect(types).toContain("name: event");
  expect(types).toContain("id: ticket_type_id");
  expect(types).toContain("event_id: event_id");
  expect(types).toContain("- role: anonymous");
  expect(types).toContain("- role: user");
  expect(types).not.toMatch(/^\s+(insert|update|delete)_permissions:/m);

  expect(grants).toContain("name: ticketing_grants");
  expect(grants).toContain("promoter_id:");
  expect(grants).toContain("X-Hasura-User-Id");
  expect(grants).toContain("profile_id:");
  expect(grants).not.toMatch(/^\s+(insert|update|delete)_permissions:/m);

  expect(reservations).toContain("name: ticket_reservations");
  expect(reservations).toContain("name: event");
  expect(reservations).toContain("name: ticket_type");
  expect(reservations).toContain("ticket_type_id: id");
  expect(reservations).toContain("attendee_name");
  expect(reservations).toContain("attendee_email");
  expect(reservations).toContain("promoter_id:");
  expect(reservations).toContain("active:");
  expect(reservations).not.toMatch(/^\s+(insert|update|delete)_permissions:/m);

  expect(receipts).toContain("name: ticket_reservation_receipts");
  expect(receipts).toContain("- role: anonymous");
  expect(receipts).toContain("- role: user");
  expect(receipts).toContain("- id");
  expect(receipts).not.toContain("attendee_name");
  expect(receipts).not.toContain("attendee_email");

  expect(availability).toContain("name: ticket_availability");
  expect(availability).toContain("- role: anonymous");
  expect(availability).toContain("- role: user");
  expect(availability).toContain("remaining");
  expect(availability).not.toContain("attendee_name");

  expect(functions).toContain("!include public_create_ticket_type.yaml");
  expect(functions).toContain("!include public_reserve_tickets.yaml");
  expect(functions).toContain("!include public_set_ticketing_access.yaml");
  for (const [name, metadata] of [
    ["create_ticket_type", createType],
    ["reserve_tickets", reserve],
    ["set_ticketing_access", setAccess],
  ]) {
    expect(metadata).toContain(`name: ${name}`);
    expect(metadata).toContain("session_argument: hasura_session");
    expect(metadata).toContain("exposed_as: mutation");
  }
  expect(createType).toContain("- role: user");
  expect(setAccess).toContain("- role: user");
  expect(reserve).toContain("- role: anonymous");
  expect(reserve).toContain("- role: user");
});

it("maps the reservation event relationship manually because the schema only has a composite foreign key", async () => {
  const [reservations, migration] = await Promise.all([
    readFile("hasura/metadata/databases/default/tables/public_ticket_reservations.yaml", "utf8"),
    readFile("hasura/migrations/default/1796620000000_ticketing/up.sql", "utf8"),
  ]);
  const table = migration.slice(migration.indexOf("CREATE TABLE public.ticket_reservations"));

  expect(table).toContain("FOREIGN KEY (ticket_type_id, event_id)");
  expect(table.slice(0, table.indexOf(");"))).not.toMatch(/event_id uuid NOT NULL REFERENCES|FOREIGN KEY \(event_id\)/);
  expect(reservations).not.toContain("foreign_key_constraint_on: event_id");
  expect(reservations).toMatch(
    /- name: event\n\s+using:\n\s+manual_configuration:\n\s+remote_table:\n\s+schema: public\n\s+name: events\n\s+column_mapping:\n\s+event_id: id/,
  );
});
