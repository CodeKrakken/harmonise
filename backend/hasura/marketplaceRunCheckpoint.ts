import { createHash, randomUUID } from "node:crypto";
import {
  closeSync, constants, fstatSync, fsyncSync, linkSync, lstatSync, openSync, readFileSync,
  realpathSync, statSync, unlinkSync, writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

type Snapshot = Record<string, unknown>;
type CleanupEvidence = { records: unknown[]; history: unknown[] };

const ROOT = realpathSync(fileURLToPath(new URL("../..", import.meta.url)));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const RECORD_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TABLES = [
  "user_accounts", "profiles", "band_profiles", "promoter_profiles", "venue_profiles",
  "events", "performance_slots", "gig_applications", "confirmed_bookings",
  "venue_availability", "venue_booking_requests", "reviews", "ticket_types",
  "ticketing_grants", "ticket_reservations",
];
const TARGET = {
  project: "snowy-frog-04228173",
  branch: "br-shy-flower-bjkkupp1",
  database: "neondb",
  hasura: "https://harmonise-test.hasura.app/v1/graphql",
};
const MAX_BYTES = 64 * 1024 * 1024;
const RECORD_TYPES = new Set([
  "events", "performance_slots", "gig_applications", "confirmed_bookings", "venue_booking_requests",
  "venue_availability", "ticket_types", "ticket_reservations", "reviews",
]);

function privateDirectory(path: string): string {
  if (!isAbsolute(path) || !lstatSync(path).isDirectory()) {
    throw new Error("Run checkpoint directory must be an absolute, non-symlink directory.");
  }
  const resolved = realpathSync(path);
  const inside = relative(ROOT, resolved);
  const stat = statSync(resolved);
  if (inside === "" || (inside !== ".." && !inside.startsWith(`..${sep}`) && !isAbsolute(inside)) ||
      !stat.isDirectory() || (stat.mode & 0o077) !== 0 ||
      (typeof process.getuid === "function" && stat.uid !== process.getuid())) {
    throw new Error("Run checkpoint directory must be private, owned by the operator and outside the repository.");
  }
  return resolved;
}

function checkedRunId(runId: string): string {
  if (!UUID.test(runId)) throw new Error("Invalid run checkpoint ID.");
  return runId;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validBaseline(value: unknown): value is Snapshot {
  return isObject(value) && Object.keys(value).length === TABLES.length &&
    TABLES.every((table) => Object.hasOwn(value, table) && Array.isArray(value[table]));
}

function privateFile(path: string, flags: number): number {
  const fd = openSync(path, flags | constants.O_NOFOLLOW, 0o600);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || (stat.mode & 0o077) !== 0 || stat.nlink !== 1 ||
        (typeof process.getuid === "function" && stat.uid !== process.getuid())) {
      throw new Error("Run checkpoint must be a private, singly linked file owned by the operator.");
    }
    return fd;
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}

function syncDirectory(directory: string): void {
  const fd = openSync(directory, constants.O_RDONLY | constants.O_DIRECTORY);
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function writeNewFile(directory: string, name: string, value: unknown): void {
  const data = `${JSON.stringify(value)}\n`;
  if (Buffer.byteLength(data) > MAX_BYTES) throw new Error("Run checkpoint exceeds the size limit.");
  const temporary = join(directory, `.${name}.${randomUUID()}.tmp`);
  const fd = privateFile(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL);
  try {
    try {
      writeFileSync(fd, data);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    linkSync(temporary, join(directory, name));
  } finally {
    unlinkSync(temporary);
  }
  syncDirectory(directory);
}

function readFile(directory: string, name: string): unknown {
  const fd = privateFile(join(directory, name), constants.O_RDONLY);
  try {
    if (fstatSync(fd).size > MAX_BYTES) throw new Error("Run checkpoint exceeds the size limit.");
    const data = readFileSync(fd, "utf8");
    if (!data.endsWith("\n")) throw new Error("Run checkpoint is incomplete.");
    try { return JSON.parse(data); } catch { throw new Error("Run checkpoint is invalid."); }
  } finally {
    closeSync(fd);
  }
}

function checkpointPath(runId: string): string {
  return `${checkedRunId(runId)}.baseline.json`;
}

function createMarketplaceCheckpoint(directory: string, runId: string, baseline: Snapshot): void {
  const target = privateDirectory(directory);
  if (!validBaseline(baseline)) throw new Error("Marketplace baseline is incomplete.");
  writeNewFile(target, checkpointPath(runId), { version: 1, runId, target: TARGET, baseline });
}

function readMarketplaceCheckpoint(directory: string, runId: string): Snapshot {
  const target = privateDirectory(directory);
  const value = readFile(target, checkpointPath(runId));
  const recordedTarget = isObject(value) && isObject(value.target) ? value.target : undefined;
  if (!isObject(value) || Object.keys(value).sort().join(",") !== "baseline,runId,target,version" ||
      value.version !== 1 || value.runId !== runId || !recordedTarget ||
      Object.keys(recordedTarget).length !== Object.keys(TARGET).length ||
      Object.entries(TARGET).some(([key, expected]) => recordedTarget[key] !== expected) ||
      !validBaseline(value.baseline)) {
    throw new Error("Run checkpoint does not match the approved target and baseline.");
  }
  return value.baseline;
}

function writeMarketplaceCleanupReport(directory: string, runId: string, evidence: CleanupEvidence): void {
  const target = privateDirectory(directory);
  const baseline = readMarketplaceCheckpoint(target, runId);
  const baselineHash = createHash("sha256").update(JSON.stringify(baseline)).digest("hex");
  const validRecordId = (type: unknown, id: unknown) =>
    typeof id === "string" && (type === "venue_availability"
      ? id === "user_3NCHYu2ESwFuPGbXeAV9OX45xGl"
      : RECORD_UUID.test(id));
  if (!isObject(evidence) || Object.keys(evidence).sort().join(",") !== "history,records" ||
      !Array.isArray(evidence.records) || !Array.isArray(evidence.history) ||
      evidence.records.some((entry) => !isObject(entry) ||
        typeof entry.record_type !== "string" || !RECORD_TYPES.has(entry.record_type) ||
        !validRecordId(entry.record_type, entry.record_id) ||
        !(entry.event_id === null || (typeof entry.event_id === "string" && RECORD_UUID.test(entry.event_id)))) ||
      evidence.history.some((entry) => !isObject(entry) ||
        typeof entry.record_type !== "string" || !RECORD_TYPES.has(entry.record_type) ||
        !validRecordId(entry.record_type, entry.record_id) ||
        !["INSERT", "UPDATE", "DELETE"].includes(String(entry.operation))) ||
      evidence.records.some((entry) => isObject(entry) && Object.keys(entry).sort().join(",") !== "event_id,record_id,record_type") ||
      evidence.history.some((entry) => isObject(entry) && Object.keys(entry).sort().join(",") !== "operation,record_id,record_type")) {
    throw new Error("Run cleanup provenance evidence is invalid.");
  }
  const name = `${checkedRunId(runId)}.verified.json`;
  const report = { version: 1, runId, baselineHash, status: "cleanup-verified", ...evidence };
  try {
    writeNewFile(target, name, report);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
    const existing = readFile(target, name);
    if (!isObject(existing) || Object.keys(existing).length !== 6 ||
        JSON.stringify(existing) !== JSON.stringify(report)) {
      throw new Error("Existing cleanup report does not match the verified run.");
    }
  }
}

export { createMarketplaceCheckpoint, readMarketplaceCheckpoint, writeMarketplaceCleanupReport };
export type { CleanupEvidence };
