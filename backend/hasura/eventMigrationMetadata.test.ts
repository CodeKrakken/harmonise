// @vitest-environment node
import { readFile } from "node:fs/promises";
import {
  beforeAll,
  describe,
  expect,
  it,
} from "vitest";

let databases: string;
let tableIndex: string;
let functionIndex: string;
let events: string;
let slots: string;
let publish: string;
let edit: string;
let complete: string;
let cancel: string;

describe("active event Hasura metadata", () => {
  beforeAll(async () => {
    [
      databases,
      tableIndex,
      functionIndex,
      events,
      slots,
      publish,
      edit,
      complete,
      cancel,
    ] = await Promise.all([
      readFile("hasura/metadata/databases/databases.yaml", "utf8"),
      readFile("hasura/metadata/databases/default/tables/tables.yaml", "utf8"),
      readFile("hasura/metadata/databases/default/functions/functions.yaml", "utf8"),
      readFile("hasura/metadata/databases/default/tables/public_events.yaml", "utf8"),
      readFile("hasura/metadata/databases/default/tables/public_performance_slots.yaml", "utf8"),
      readFile("hasura/metadata/databases/default/functions/public_publish_event.yaml", "utf8"),
      readFile("hasura/metadata/databases/default/functions/public_edit_event.yaml", "utf8"),
      readFile("hasura/metadata/databases/default/functions/public_complete_event.yaml", "utf8"),
      readFile("hasura/metadata/databases/default/functions/public_cancel_event.yaml", "utf8"),
    ]);
  });

  it("includes the event tables and session-injected mutation functions", () => {
    expect(databases).toContain(
      "functions: !include default/functions/functions.yaml",
    );
    expect(tableIndex).toContain('"!include public_events.yaml"');
    expect(tableIndex).toContain('"!include public_performance_slots.yaml"');
    expect(functionIndex).toContain('"!include public_publish_event.yaml"');
    expect(functionIndex).toContain('"!include public_edit_event.yaml"');
    expect(functionIndex).toContain('"!include public_complete_event.yaml"');
    expect(functionIndex).toContain('"!include public_cancel_event.yaml"');

    for (const metadata of [publish, edit, complete, cancel]) {
      expect(metadata).toContain("exposed_as: mutation");
      expect(metadata).toContain("session_argument: hasura_session");
      expect(metadata).toContain("role: user");
    }
  });

  it("limits event and slot reads to public events or the event owner", () => {
    expect(events).toContain("- role: anonymous");
    expect(events).toContain("- role: user");
    expect(events).toContain("_nin: [draft, cancelled]");
    expect(events).toContain("status_before_cancellation:");
    expect(events).toContain("_eq: open");
    expect(events).toContain("_eq: X-Hasura-User-Id");
    expect(events).toContain("name: performance_slots");
    expect(slots).toContain("name: event");
    expect(slots).toContain("_nin: [draft, cancelled]");
    expect(slots).toContain("status_before_cancellation:");
    expect(slots).toContain("_eq: open");
    expect(slots).toContain("_eq: X-Hasura-User-Id");

    for (const metadata of [events, slots]) {
      expect(metadata).not.toContain("insert_permissions");
      expect(metadata).not.toContain("update_permissions");
      expect(metadata).not.toContain("delete_permissions");
    }
  });
});
