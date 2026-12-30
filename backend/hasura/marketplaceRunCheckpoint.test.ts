// @vitest-environment node
import { chmodSync, linkSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createMarketplaceCheckpoint, readMarketplaceCheckpoint, writeMarketplaceCleanupReport,
} from "./marketplaceRunCheckpoint";

const run = "11111111-1111-4111-8111-111111111111";
const tables = [
  "user_accounts", "profiles", "band_profiles", "promoter_profiles", "venue_profiles",
  "events", "performance_slots", "gig_applications", "confirmed_bookings",
  "venue_availability", "venue_booking_requests", "reviews", "ticket_types",
  "ticketing_grants", "ticket_reservations",
];
const baseline = Object.fromEntries(tables.map((table) => [table, []]));
const directories: string[] = [];

function directory(): string {
  const path = mkdtempSync(join(tmpdir(), "harmonise-checkpoint-test-"));
  directories.push(path);
  return path;
}

afterEach(() => {
  for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true });
});

describe("private marketplace run checkpoints", () => {
  it("persists a complete baseline and supports an idempotent verified cleanup report", () => {
    const path = directory();
    const original = { ...baseline, events: [{ id: "pre-existing" }] };
    createMarketplaceCheckpoint(path, run, original);
    expect(readMarketplaceCheckpoint(path, run)).toEqual(original);
    expect(() => createMarketplaceCheckpoint(path, run, original)).toThrow();
    const evidence = {
      records: [{ record_type: "events", record_id: run, event_id: null }],
      history: [{ record_type: "events", record_id: run, operation: "DELETE" }],
    };
    writeMarketplaceCleanupReport(path, run, evidence);
    const report = readFileSync(join(path, `${run}.verified.json`), "utf8");
    writeMarketplaceCleanupReport(path, run, evidence);
    expect(readFileSync(join(path, `${run}.verified.json`), "utf8")).toBe(report);
    expect(report).toContain('"status":"cleanup-verified"');
    expect(report).toContain(run);
    expect(report).not.toContain("pre-existing");
  });

  it("rejects incomplete snapshots, invalid IDs and non-private directories", () => {
    const path = directory();
    expect(() => createMarketplaceCheckpoint(path, run, { events: [] })).toThrow("baseline is incomplete");
    expect(() => createMarketplaceCheckpoint(path, "../other", baseline)).toThrow("Invalid run checkpoint ID");
    expect(() => createMarketplaceCheckpoint(".", run, baseline)).toThrow("absolute");
    chmodSync(path, 0o755);
    expect(() => createMarketplaceCheckpoint(path, run, baseline)).toThrow("must be private");
  });

  it("rejects changed targets, truncated files, loose permissions and hard links", () => {
    const path = directory();
    const file = join(path, `${run}.baseline.json`);
    createMarketplaceCheckpoint(path, run, baseline);
    const original = readFileSync(file, "utf8");
    writeFileSync(file, original.replace("harmonise-test.hasura.app", "harmonise.hasura.app"));
    expect(() => readMarketplaceCheckpoint(path, run)).toThrow("approved target");
    writeFileSync(file, original.slice(0, -1));
    expect(() => readMarketplaceCheckpoint(path, run)).toThrow("incomplete");
    writeFileSync(file, original);
    chmodSync(file, 0o644);
    expect(() => readMarketplaceCheckpoint(path, run)).toThrow("private");
    chmodSync(file, 0o600);
    linkSync(file, join(path, "other-link"));
    expect(() => readMarketplaceCheckpoint(path, run)).toThrow("singly linked");
  });

  it("refuses symlinked checkpoint files and forged cleanup reports", () => {
    const path = directory();
    const file = join(path, `${run}.baseline.json`);
    symlinkSync("/dev/null", file);
    expect(() => createMarketplaceCheckpoint(path, run, baseline)).toThrow();
    rmSync(file);
    createMarketplaceCheckpoint(path, run, baseline);
    writeFileSync(join(path, `${run}.verified.json`), "{}\n", { mode: 0o600 });
    expect(() => writeMarketplaceCleanupReport(path, run, { records: [], history: [] })).toThrow("does not match");
    expect(() => writeMarketplaceCleanupReport(path, run, {
      records: [{ record_type: "events", record_id: run, event_id: null, token: "secret" }], history: [],
    })).toThrow("provenance evidence is invalid");
  });
});
