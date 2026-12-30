import {
  closeSync, constants, fstatSync, fsyncSync, openSync, readFileSync,
  mkdirSync, realpathSync, rmdirSync, statSync, writeFileSync, writeSync,
} from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import type { Page, Route } from "@playwright/test";
import { createClerkInstanceReader } from "./clerkFixtureReader.ts";
import { refuseUnpreparedLiveTests } from "./isolatedTestGuard.ts";

type Role = "band" | "promoter" | "venue";
type Identity = { id: string; email: string };
type Header = {
  kind: "run";
  runId: string;
  approvalId: string;
  target: {
    project: string;
    branch: string;
    database: string;
    hasuraHost: string;
    metadataDatabase: string;
    identity?: ExistingTestIdentityEvidence;
  };
  baselineCapturedAt: string;
  baselineComplete: true;
  protectedUsers: Identity[];
};

type ExistingTestIdentityEvidence = {
  kind: "existing-test";
  verifiedAt: string;
  neon: { project: string; branch: string; database: string };
  hasura: { endpoint: string; source: string; role: string };
  clerk: { instanceId: string; domain: string; development: true };
  accounts: { band: string; promoter: string; venue: string };
};

const EXISTING_TEST_IDENTITY = {
  neon: { project: "snowy-frog-04228173", branch: "br-shy-flower-bjkkupp1", database: "neondb" },
  hasura: { endpoint: "harmonise-test.hasura.app/v1/graphql", source: "default", role: "harmonise_test_runtime" },
  clerk: { domain: "mighty-sparrow-6930.clerk.accounts.dev", development: true as const },
  accounts: {
    band: "user_3NCFaE9CfjuK2zfTFxlk1DM4yWd",
    promoter: "user_3NCHELukSMVhUMljqjxzWVcOUck",
    venue: "user_3NCHYu2ESwFuPGbXeAV9OX45xGl",
  },
};
type ClerkCreation =
  | { kind: "clerk-creation"; status: "started"; operationId: string; runId: string;
      instanceId: string; role: Role; startedAt: string }
  | { kind: "clerk-creation"; status: "registration-started"; operationId: string; runId: string;
      instanceId: string; role: Role; clientId: string; signUpId: string; recordedAt: string }
  | { kind: "clerk-creation"; status: "registration-user-observed"; operationId: string; runId: string;
      instanceId: string; role: Role; userId: string; recordedAt: string }
  | { kind: "clerk-creation"; status: "observed"; operationId: string; runId: string;
      instanceId: string; role: Role; userId: string; createdAt: string; recordedAt: string;
      provenance: "unverified-provider-response" | "unverified-registration-response";
      cleanupStatus: "blocked"; cleanupOutcome: "not-attempted" }
  | { kind: "clerk-creation"; status: "unknown"; operationId: string; runId: string;
      instanceId: string; role: Role; recordedAt: string }
  | { kind: "clerk-creation"; status: "verified"; operationId: string; runId: string;
      instanceId: string; role: Role; userId: string; recordedAt: string;
      provenance: "provider-create-and-readback" | "browser-signup-and-readback";
      cleanupStatus: "pending"; cleanupOutcome: "not-attempted" };
type Entry =
  | { kind: "identity"; role: Role; id: string; email: string }
  | ClerkCreation
  | { kind: "record"; table: string; id: string; parents: string[] }
  | { kind: "operation"; id: string; action: string; status: "started" | "succeeded" | "failed" | "unknown"; records: string[] }
  | { kind: "reconciliation"; operationId: string; outcome: "confirmed_applied" | "confirmed_absent" }
  | { kind: "cleanup"; status: "pending" | "blocked" | "branch-removed" | "identities-removed" | "verified" };

const ROOT = realpathSync(fileURLToPath(new URL("../..", import.meta.url)));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const USER = /^user_[a-zA-Z0-9]+$/;
const CLERK_ID = /^[a-zA-Z0-9_-]{1,200}$/;
const EMAIL = /^[^\s@]+@[^\s@]+$/;
const TABLES = new Set([
  "user_accounts", "profiles", "band_profiles", "promoter_profiles", "venue_profiles",
  "events", "performance_slots", "gig_applications", "confirmed_bookings",
  "venue_availability", "venue_booking_requests", "accepted_event_venues",
  "reviews", "ticket_types", "ticket_reservations", "ticketing_grants",
]);
const ACTIONS = new Set([
  "register", "provision", "save_profile", "publish", "insert_draft", "apply",
  "invite", "respond_invitation", "request_venue", "respond_venue", "cancel",
  "edit", "complete", "decline_applications", "save_venue_availability",
  "respond_venue", "permission_probe", "transaction", "verify_cleanup",
]);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasKeys(value: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function validId(value: unknown): value is string {
  return typeof value === "string" && (UUID.test(value) || USER.test(value));
}

function validTime(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value;
}

function assertExistingTestIdentity(value: unknown, target: Record<string, unknown>, protectedUsers: readonly Identity[]): void {
  if (!Object.hasOwn(target, "identity")) {
    if (target.branch === "br-shy-flower-bjkkupp1" || target.project === "snowy-frog-04228173" ||
        target.hasuraHost === "harmonise-test.hasura.app") {
      throw new Error("Shared test target requires independently verified existing-test identity evidence.");
    }
    return;
  }
  if (!isObject(value) || !isObject(target.identity)) {
    throw new Error("Existing-test identity evidence is incomplete.");
  }
  const evidence = target.identity;
  if (!hasKeys(evidence, ["kind", "verifiedAt", "neon", "hasura", "clerk", "accounts"]) ||
      evidence.kind !== "existing-test" || !validTime(evidence.verifiedAt)) {
    throw new Error("Existing-test identity evidence is incomplete.");
  }
  if (!isObject(evidence.neon) || !isObject(evidence.hasura) ||
      !isObject(evidence.clerk) || !isObject(evidence.accounts)) {
    throw new Error("Existing-test identity evidence is incomplete.");
  }
  if (!hasKeys(evidence.neon, ["project", "branch", "database"]) ||
      evidence.neon.project !== EXISTING_TEST_IDENTITY.neon.project ||
      evidence.neon.branch !== EXISTING_TEST_IDENTITY.neon.branch ||
      evidence.neon.database !== EXISTING_TEST_IDENTITY.neon.database ||
      target.project !== evidence.neon.project || target.branch !== evidence.neon.branch ||
      target.database !== evidence.neon.database) {
    throw new Error("Existing-test Neon identity is mismatched or missing.");
  }
  if (!hasKeys(evidence.hasura, ["endpoint", "source", "role"]) ||
      evidence.hasura.endpoint !== EXISTING_TEST_IDENTITY.hasura.endpoint ||
      evidence.hasura.source !== EXISTING_TEST_IDENTITY.hasura.source ||
      evidence.hasura.role !== EXISTING_TEST_IDENTITY.hasura.role ||
      target.hasuraHost !== "harmonise-test.hasura.app") {
    throw new Error("Existing-test Hasura identity is mismatched or missing.");
  }
  if (!hasKeys(evidence.clerk, ["instanceId", "domain", "development"]) ||
      typeof evidence.clerk.instanceId !== "string" ||
      !/^ins_[a-zA-Z0-9]+$/.test(evidence.clerk.instanceId) ||
      evidence.clerk.domain !== EXISTING_TEST_IDENTITY.clerk.domain ||
      evidence.clerk.development !== true) {
    throw new Error("Existing-test Clerk identity is mismatched or missing.");
  }
  if (!hasKeys(evidence.accounts, ["band", "promoter", "venue"]) ||
      evidence.accounts.band !== EXISTING_TEST_IDENTITY.accounts.band ||
      evidence.accounts.promoter !== EXISTING_TEST_IDENTITY.accounts.promoter ||
      evidence.accounts.venue !== EXISTING_TEST_IDENTITY.accounts.venue) {
    throw new Error("Existing-test account identity is mismatched or missing.");
  }
  const protectedIds = new Set(protectedUsers.map((user) => user.id));
  const accountIds = Object.values(evidence.accounts);
  if (protectedIds.size !== 3 ||
      accountIds.some((id) => typeof id !== "string" || !protectedIds.has(id as string))) {
    throw new Error("Existing-test account evidence does not match the protected baseline.");
  }
}

function validateHeader(value: unknown): asserts value is Header {
  if (!isObject(value) || !hasKeys(value, ["kind", "runId", "approvalId", "target", "baselineCapturedAt", "baselineComplete", "protectedUsers"]) ||
      value.kind !== "run" || typeof value.runId !== "string" || !/^[0-9a-f]{32}$/.test(value.runId) ||
      typeof value.approvalId !== "string" || !UUID.test(value.approvalId) ||
      !isObject(value.target) ||
      !(hasKeys(value.target, ["project", "branch", "database", "hasuraHost", "metadataDatabase"]) ||
        hasKeys(value.target, ["project", "branch", "database", "hasuraHost", "metadataDatabase", "identity"])) ||
      typeof value.target.project !== "string" || !/^[-a-z0-9]+$/.test(value.target.project) ||
      typeof value.target.branch !== "string" || !/^br-[-a-z0-9]+$/.test(value.target.branch) ||
      typeof value.target.database !== "string" || !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(value.target.database) ||
      typeof value.target.metadataDatabase !== "string" ||
      !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(value.target.metadataDatabase) ||
      value.target.metadataDatabase === value.target.database ||
      typeof value.target.hasuraHost !== "string" ||
      !/^[a-z0-9.-]+$/.test(value.target.hasuraHost) ||
      value.baselineComplete !== true || typeof value.baselineCapturedAt !== "string" ||
      !Number.isFinite(Date.parse(value.baselineCapturedAt)) ||
      Date.parse(value.baselineCapturedAt) > Date.now() ||
      !Array.isArray(value.protectedUsers) || value.protectedUsers.length < 3 ||
      !value.protectedUsers.every((user: unknown) =>
        isObject(user) && hasKeys(user, ["id", "email"]) &&
        typeof user.id === "string" && USER.test(user.id) &&
        typeof user.email === "string" && EMAIL.test(user.email),
      ) ||
      new Set(value.protectedUsers.map((user: Identity) => user.id)).size < 3) {
    throw new Error("Invalid or incomplete protected-user baseline.");
  }
  assertExistingTestIdentity(value, value.target as unknown as Record<string, unknown>,
    value.protectedUsers as Identity[]);
}

function validateEntry(value: unknown, header: Header, entries: Entry[]): asserts value is Entry {
  if (!isObject(value)) throw new Error("Invalid ledger entry.");
  if (value.kind === "clerk-creation") {
    if (typeof value.operationId !== "string" || !UUID.test(value.operationId) ||
        value.runId !== header.runId || typeof value.instanceId !== "string" ||
        !/^ins_[a-zA-Z0-9]+$/.test(value.instanceId) ||
        (value.role !== "band" && value.role !== "promoter" && value.role !== "venue")) {
      throw new Error("Invalid Clerk creation evidence.");
    }
    const previous = entries.filter((entry) => entry.kind === "clerk-creation" &&
      entry.operationId === value.operationId);
    if (value.status === "started" &&
        hasKeys(value, ["kind", "status", "operationId", "runId", "instanceId", "role", "startedAt"]) &&
        validTime(value.startedAt) && previous.length === 0 &&
        unresolvedOperations(entries).length === 0 &&
        !entries.some((entry) => (entry.kind === "clerk-creation" || entry.kind === "identity") &&
          entry.role === value.role) &&
        !entries.some((entry) => entry.kind === "clerk-creation" && entry.instanceId !== value.instanceId)) {
      return;
    }
    const start = previous[0];
    if (value.status === "registration-started" &&
        hasKeys(value, ["kind", "status", "operationId", "runId", "instanceId", "role",
          "clientId", "signUpId", "recordedAt"]) &&
        previous.length === 1 && start.kind === "clerk-creation" && start.status === "started" &&
        start.runId === value.runId && start.instanceId === value.instanceId && start.role === value.role &&
        typeof value.clientId === "string" && CLERK_ID.test(value.clientId) &&
        typeof value.signUpId === "string" && CLERK_ID.test(value.signUpId) &&
        validTime(value.recordedAt) && value.recordedAt >= start.startedAt) {
      return;
    }
    if (value.status === "registration-user-observed" &&
        hasKeys(value, ["kind", "status", "operationId", "runId", "instanceId", "role", "userId", "recordedAt"]) &&
        previous.length === 2 && start.kind === "clerk-creation" && start.status === "started" &&
        previous[1].kind === "clerk-creation" && previous[1].status === "registration-started" &&
        start.runId === value.runId && start.instanceId === value.instanceId && start.role === value.role &&
        typeof value.userId === "string" && USER.test(value.userId) &&
        !header.protectedUsers.some((user) => user.id === value.userId) &&
        !entries.some((entry) => entry.kind === "clerk-creation" &&
          (entry.status === "registration-user-observed" || entry.status === "observed") &&
          entry.userId === value.userId) &&
        validTime(value.recordedAt) && value.recordedAt >= previous[1].recordedAt) {
      return;
    }
    if (value.status === "verified" &&
        hasKeys(value, ["kind", "status", "operationId", "runId", "instanceId", "role", "userId",
          "recordedAt", "provenance", "cleanupStatus", "cleanupOutcome"]) &&
        previous.length === 2 && start.kind === "clerk-creation" && start.status === "started" &&
        previous[1].kind === "clerk-creation" && previous[1].status === "observed" &&
        previous[1].provenance === "unverified-provider-response" &&
        start.runId === value.runId && start.instanceId === value.instanceId && start.role === value.role &&
        previous[1].userId === value.userId && validTime(value.recordedAt) &&
        value.recordedAt >= previous[1].recordedAt &&
        value.provenance === "provider-create-and-readback" &&
        value.cleanupStatus === "pending" && value.cleanupOutcome === "not-attempted") {
      return;
    }
    if (value.status === "verified" &&
        hasKeys(value, ["kind", "status", "operationId", "runId", "instanceId", "role", "userId",
          "recordedAt", "provenance", "cleanupStatus", "cleanupOutcome"]) &&
        previous.length === 4 && start.kind === "clerk-creation" && start.status === "started" &&
        previous[1].kind === "clerk-creation" && previous[1].status === "registration-started" &&
        previous[2].kind === "clerk-creation" && previous[2].status === "registration-user-observed" &&
        previous[3].kind === "clerk-creation" && previous[3].status === "observed" &&
        previous[3].provenance === "unverified-registration-response" &&
        start.runId === value.runId && start.instanceId === value.instanceId && start.role === value.role &&
        previous[2].userId === value.userId && previous[3].userId === value.userId &&
        validTime(value.recordedAt) && value.recordedAt >= previous[3].recordedAt &&
        value.provenance === "browser-signup-and-readback" &&
        value.cleanupStatus === "pending" && value.cleanupOutcome === "not-attempted") {
      return;
    }
    if (value.status === "observed" && previous.length === 3 &&
        start.kind === "clerk-creation" && start.status === "started" &&
        previous[1].kind === "clerk-creation" && previous[1].status === "registration-started" &&
        previous[2].kind === "clerk-creation" && previous[2].status === "registration-user-observed" &&
        start.runId === value.runId && start.instanceId === value.instanceId && start.role === value.role &&
        hasKeys(value, ["kind", "status", "operationId", "runId", "instanceId", "role", "userId",
          "createdAt", "recordedAt", "provenance", "cleanupStatus", "cleanupOutcome"]) &&
        value.userId === previous[2].userId && validTime(value.createdAt) && validTime(value.recordedAt) &&
        value.createdAt >= start.startedAt && value.createdAt <= value.recordedAt &&
        value.recordedAt >= previous[2].recordedAt &&
        value.provenance === "unverified-registration-response" &&
        value.cleanupStatus === "blocked" && value.cleanupOutcome === "not-attempted" &&
        !entries.some((entry) => entry.kind === "clerk-creation" &&
          entry.status === "observed" && entry.userId === value.userId)) {
      return;
    }
    if (value.status === "verified" &&
        hasKeys(value, ["kind", "status", "operationId", "runId", "instanceId", "role", "userId",
          "recordedAt", "provenance", "cleanupStatus", "cleanupOutcome"]) &&
        previous.length === 3 && start.kind === "clerk-creation" && start.status === "started" &&
        previous[1].kind === "clerk-creation" && previous[1].status === "registration-started" &&
        previous[2].kind === "clerk-creation" && previous[2].status === "observed" &&
        previous[2].provenance === "unverified-registration-response" &&
        start.runId === value.runId && start.instanceId === value.instanceId && start.role === value.role &&
        previous[2].userId === value.userId && validTime(value.recordedAt) &&
        value.recordedAt >= previous[2].recordedAt &&
        value.provenance === "browser-signup-and-readback" &&
        value.cleanupStatus === "pending" && value.cleanupOutcome === "not-attempted") {
      return;
    }
    if (value.status === "observed" && previous.length === 2 &&
        start.kind === "clerk-creation" && start.status === "started" &&
        previous[1].kind === "clerk-creation" && previous[1].status === "registration-started" &&
        start.runId === value.runId && start.instanceId === value.instanceId && start.role === value.role &&
        hasKeys(value, ["kind", "status", "operationId", "runId", "instanceId", "role", "userId",
          "createdAt", "recordedAt", "provenance", "cleanupStatus", "cleanupOutcome"]) &&
        typeof value.userId === "string" && USER.test(value.userId) &&
        validTime(value.createdAt) && validTime(value.recordedAt) &&
        value.createdAt >= start.startedAt && value.createdAt <= value.recordedAt &&
        value.recordedAt >= previous[1].recordedAt &&
        value.provenance === "unverified-registration-response" &&
        value.cleanupStatus === "blocked" && value.cleanupOutcome === "not-attempted" &&
        !header.protectedUsers.some((user) => user.id === value.userId) &&
        !entries.some((entry) => entry.kind === "clerk-creation" &&
          entry.status === "observed" && entry.userId === value.userId)) {
      return;
    }
    if (previous.length !== 1 || start.kind !== "clerk-creation" || start.status !== "started" ||
        start.runId !== value.runId || start.instanceId !== value.instanceId || start.role !== value.role ||
        !validTime(value.recordedAt) || value.recordedAt < start.startedAt) {
      throw new Error("Invalid Clerk creation transition.");
    }
    if (value.status === "unknown" &&
        hasKeys(value, ["kind", "status", "operationId", "runId", "instanceId", "role", "recordedAt"])) {
      return;
    }
    if (value.status === "observed" &&
        hasKeys(value, ["kind", "status", "operationId", "runId", "instanceId", "role", "userId",
          "createdAt", "recordedAt", "provenance", "cleanupStatus", "cleanupOutcome"]) &&
        typeof value.userId === "string" && USER.test(value.userId) &&
        validTime(value.createdAt) && value.createdAt >= start.startedAt && value.createdAt <= value.recordedAt &&
        (value.provenance === "unverified-provider-response" ||
          value.provenance === "unverified-registration-response") &&
        value.cleanupStatus === "blocked" && value.cleanupOutcome === "not-attempted" &&
        !header.protectedUsers.some((user) => user.id === value.userId) &&
        !entries.some((entry) => entry.kind === "clerk-creation" &&
          entry.status === "observed" && entry.userId === value.userId)) {
      return;
    }
    throw new Error("Invalid or unverified Clerk creation observation.");
  }
  if (value.kind === "identity" && hasKeys(value, ["kind", "role", "id", "email"]) &&
      (value.role === "band" || value.role === "promoter" || value.role === "venue") &&
      typeof value.id === "string" && USER.test(value.id) &&
      value.email === `hm+clerk_test_${header.runId}_${value.role}@example.com`) {
    if (header.protectedUsers.some((user) => user.id === value.id || user.email.toLowerCase() === value.email) ||
        entries.some((entry) => entry.kind === "identity" &&
          (entry.id === value.id || entry.role === value.role || entry.email === value.email))) {
      throw new Error("Fixture identity overlaps another identity or the protected baseline.");
    }
    return;
  }
  if (value.kind === "record" && hasKeys(value, ["kind", "table", "id", "parents"]) &&
      typeof value.table === "string" && TABLES.has(value.table) && validId(value.id) &&
      Array.isArray(value.parents) && value.parents.every(validId)) {
    if (entries.some((entry) => entry.kind === "record" &&
      entry.table === value.table && entry.id === value.id)) {
      throw new Error("Duplicate ledger record.");
    }
    if (value.parents.some((parent: string) => !entries.some((entry) =>
      (entry.kind === "identity" || entry.kind === "record") && entry.id === parent))) {
      throw new Error("Ledger dependency has not been recorded.");
    }
    return;
  }
  if (value.kind === "operation" && hasKeys(value, ["kind", "id", "action", "status", "records"]) &&
      typeof value.id === "string" && UUID.test(value.id) &&
      typeof value.action === "string" && ACTIONS.has(value.action) &&
      (value.status === "started" || value.status === "succeeded" ||
        value.status === "failed" || value.status === "unknown") &&
      Array.isArray(value.records) && value.records.every(validId)) {
    const previous = entries.filter((entry) => entry.kind === "operation" && entry.id === value.id);
    if (value.status === "started" ? previous.length !== 0 || unresolvedOperations(entries).length !== 0 :
      previous.length !== 1 || previous[0].kind !== "operation" ||
        previous[0].status !== "started" || previous[0].action !== value.action ||
        JSON.stringify(previous[0].records) !== JSON.stringify(value.records)) {
      throw new Error("Invalid ledger operation transition.");
    }
    return;
  }
  if (value.kind === "cleanup" && hasKeys(value, ["kind", "status"]) &&
      ["pending", "blocked", "branch-removed", "identities-removed", "verified"].includes(String(value.status))) {
    return;
  }
  if (value.kind === "reconciliation" && hasKeys(value, ["kind", "operationId", "outcome"]) &&
      typeof value.operationId === "string" && UUID.test(value.operationId) &&
      (value.outcome === "confirmed_applied" || value.outcome === "confirmed_absent")) {
    const operations = entries.filter((entry) => entry.kind === "operation" && entry.id === value.operationId);
    const latest = operations.at(-1);
    if (!latest || latest.kind !== "operation" ||
        !["started", "unknown"].includes(latest.status) ||
        entries.some((entry) => entry.kind === "reconciliation" && entry.operationId === value.operationId)) {
      throw new Error("Ledger operation does not require reconciliation.");
    }
    if (value.outcome === "confirmed_applied" &&
        (latest.records.length === 0 || latest.records.some((id) =>
          !entries.some((entry) => (entry.kind === "identity" || entry.kind === "record") && entry.id === id)))) {
      throw new Error("Applied operations require recorded fixture evidence.");
    }
    return;
  }
  throw new Error("Invalid ledger entry.");
}

function validateLedgerData(header: unknown, values: readonly unknown[]): void {
  validateHeader(header);
  const entries: Entry[] = [];
  for (const value of values) {
    validateEntry(value, header, entries);
    entries.push(value);
  }
}

function privatePath(path: string): string {
  if (!isAbsolute(path)) throw new Error("Ledger path must be absolute.");
  const parent = realpathSync(dirname(path));
  const inside = relative(ROOT, parent);
  if (inside === "" || (inside !== ".." && !inside.startsWith(`..${sep}`) && !isAbsolute(inside))) {
    throw new Error("Ledger must be outside the repository.");
  }
  const directory = statSync(parent);
  if (!directory.isDirectory() || (directory.mode & 0o077) !== 0 ||
      (process.getuid && directory.uid !== process.getuid())) {
    throw new Error("Ledger directory must be private and owned by the current user.");
  }
  return resolve(parent, basename(path));
}

function openPrivate(path: string, flags: number): number {
  const fd = openSync(privatePath(path), flags | constants.O_NOFOLLOW, 0o600);
  const stat = fstatSync(fd);
  if (!stat.isFile() || (stat.mode & 0o077) !== 0 ||
      (process.getuid && stat.uid !== process.getuid()) || stat.nlink !== 1) {
    closeSync(fd);
    throw new Error("Ledger file must be private and owned by the current user.");
  }
  return fd;
}

function createLedger(path: string, header: Header): void {
  validateHeader(header);
  if (header.target.identity) {
    throw new Error("Existing-test ledger initialization requires authenticated infrastructure evidence.");
  }
  const fd = openPrivate(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL);
  try {
    writeFileSync(fd, `${JSON.stringify(header)}\n`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  const directory = openSync(dirname(privatePath(path)), constants.O_RDONLY | constants.O_DIRECTORY);
  try {
    fsyncSync(directory);
  } finally {
    closeSync(directory);
  }
}

function readLedgerUnlocked(path: string): { header: Header; entries: Entry[] } {
  const fd = openPrivate(path, constants.O_RDONLY);
  let contents: string;
  try {
    contents = readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
  if (!contents.endsWith("\n")) throw new Error("Ledger has an interrupted write.");
  const lines = contents.slice(0, -1).split("\n");
  let values: unknown[];
  try {
    values = lines.map((line) => JSON.parse(line) as unknown);
  } catch {
    throw new Error("Ledger contains invalid JSON.");
  }
  const header = values[0];
  validateHeader(header);
  const entries: Entry[] = [];
  for (const value of values.slice(1)) {
    validateEntry(value, header, entries);
    entries.push(value);
  }
  return { header, entries };
}

function readLedger(path: string): { header: Header; entries: Entry[] } {
  const lock = `${privatePath(path)}.lock`;
  mkdirSync(lock, { mode: 0o700 });
  try {
    return readLedgerUnlocked(path);
  } finally {
    rmdirSync(lock);
  }
}

function appendEntry(path: string, entry: Entry): void {
  const lock = `${privatePath(path)}.lock`;
  mkdirSync(lock, { mode: 0o700 });
  let retainLock = false;
  try {
    const directory = openSync(dirname(privatePath(path)), constants.O_RDONLY | constants.O_DIRECTORY);
    try {
      fsyncSync(directory);
    } finally {
      closeSync(directory);
    }
    const { header, entries } = readLedgerUnlocked(path);
    if (header.target.identity) {
      throw new Error("Existing-test ledger writes require fresh authenticated infrastructure evidence.");
    }
    validateEntry(entry, header, entries);
    const fd = openPrivate(path, constants.O_WRONLY | constants.O_APPEND);
    try {
      const line = Buffer.from(`${JSON.stringify(entry)}\n`);
      retainLock = true;
      if (writeSync(fd, line) !== line.length) throw new Error("Incomplete ledger write.");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    retainLock = false;
  } finally {
    if (!retainLock) rmdirSync(lock);
  }
}

function appendLedger(path: string, entry: Entry): void {
  if (entry.kind === "clerk-creation" && entry.status === "verified") {
    throw new Error("Clerk verification cannot be supplied as a ledger entry.");
  }
  if (entry.kind === "reconciliation") {
    throw new Error("Reconciliation requires independently verified evidence.");
  }
  if (entry.kind === "operation" && entry.status === "failed") {
    throw new Error("A failed mutation outcome requires independently verified evidence.");
  }
  appendEntry(path, entry);
}

function unresolvedOperations(entries: Entry[]): string[] {
  const operations = new Map<string, "started" | "succeeded" | "failed" | "unknown">();
  for (const entry of entries) {
    if (entry.kind === "operation") {
      operations.set(entry.id, entry.status === "failed" ? "unknown" : entry.status);
    }
    if (entry.kind === "clerk-creation") {
      operations.set(entry.operationId, entry.status === "verified" ? "succeeded" : "unknown");
    }
  }
  return [...operations].filter(([, status]) => status === "started" || status === "unknown").map(([id]) => id);
}

async function clerkRequest(path: string, secretKey: string, body?: object): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`https://api.clerk.com/v1${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        authorization: `Bearer ${secretKey}`,
        "Clerk-API-Version": "2024-10-01",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error("Clerk creation request failed.");
  }
  if (response.status !== 200) throw new Error(`Clerk creation request failed (${response.status}).`);
  try {
    return await response.json();
  } catch {
    throw new Error("Clerk returned invalid creation evidence.");
  }
}

function creationUser(value: unknown, email: string, externalId: string | null): { id: string; createdAt: string } {
  if (!isObject(value) || value.object !== "user" || typeof value.id !== "string" ||
      !USER.test(value.id) || value.external_id !== externalId ||
      typeof value.created_at !== "number" || !Number.isSafeInteger(value.created_at) ||
      typeof value.primary_email_address_id !== "string" || !Array.isArray(value.email_addresses) ||
      value.email_addresses.length !== 1 || !isObject(value.email_addresses[0]) ||
      value.email_addresses[0].object !== "email_address" ||
      value.email_addresses[0].id !== value.primary_email_address_id ||
      typeof value.email_addresses[0].email_address !== "string" ||
      value.email_addresses[0].email_address.toLowerCase() !== email.toLowerCase()) {
    throw new Error("Clerk returned incomplete creation evidence.");
  }
  const date = new Date(value.created_at);
  if (!Number.isFinite(date.getTime())) throw new Error("Clerk returned invalid creation time.");
  return { id: value.id, createdAt: date.toISOString() };
}

async function assertClerkInstance(secretKey: string, instanceId: string): Promise<void> {
  const instance = await createClerkInstanceReader(secretKey)();
  if (instance.id !== instanceId || instance.development !== true) {
    throw new Error("Clerk Development instance is not verified.");
  }
}

async function createJournaledClerkUser(
  path: string, runId: string, instanceId: string, role: Role, secretKey: string, password: string,
): Promise<string> {
  refuseUnpreparedLiveTests();
  const { header, entries } = readLedger(path);
  if (header.runId !== runId || !/^ins_[a-zA-Z0-9]+$/.test(instanceId) ||
      !["band", "promoter", "venue"].includes(role) || !secretKey.trim() || !password ||
      unresolvedOperations(entries).length !== 0 ||
      entries.some((entry) => (entry.kind === "clerk-creation" || entry.kind === "identity") && entry.role === role)) {
    throw new Error("Clerk creation requires an approved, unresolved-free run.");
  }
  const email = `hm+clerk_test_${runId}_${role}@example.com`;
  if (header.protectedUsers.some((user) => user.email.toLowerCase() === email)) {
    throw new Error("Clerk fixture overlaps a protected identity.");
  }
  await assertClerkInstance(secretKey, instanceId);
  const operationId = randomUUID();
  const base = { kind: "clerk-creation" as const, operationId, runId, instanceId, role };
  appendLedger(path, { ...base, status: "started", startedAt: new Date().toISOString() });
  const externalId = `harmonise_${runId}_${operationId}`;
  let observed = false;
  try {
    const user = creationUser(await clerkRequest("/users", secretKey, {
      email_address: [email], password, external_id: externalId,
    }), email, externalId);
    appendLedger(path, {
      ...base, status: "observed", userId: user.id, createdAt: user.createdAt,
      recordedAt: new Date().toISOString(), provenance: "unverified-provider-response",
      cleanupStatus: "blocked", cleanupOutcome: "not-attempted",
    });
    observed = true;
    await assertClerkInstance(secretKey, instanceId);
    const reread = creationUser(await clerkRequest(`/users/${user.id}`, secretKey), email, externalId);
    if (reread.id !== user.id || reread.createdAt !== user.createdAt) {
      throw new Error("Clerk creation read-back does not match.");
    }
    await assertClerkInstance(secretKey, instanceId);
    appendLedger(path, { kind: "identity", role, id: user.id, email });
    appendEntry(path, {
      ...base, status: "verified", userId: user.id, recordedAt: new Date().toISOString(),
      provenance: "provider-create-and-readback", cleanupStatus: "pending", cleanupOutcome: "not-attempted",
    });
    return user.id;
  } catch (error) {
    if (!observed) {
      try {
        const current = readLedger(path).entries.filter((entry) =>
          entry.kind === "clerk-creation" && entry.operationId === operationId);
        if (current.length === 1) {
          appendLedger(path, { ...base, status: "unknown", recordedAt: new Date().toISOString() });
        }
      } catch (journalError) {
        throw new AggregateError([error, journalError], "Clerk creation outcome could not be recorded.");
      }
    }
    throw error;
  }
}

function browserClient(page: Page): Promise<{ clientId: string; signUpId: string | undefined }> {
  return page.evaluate(() => {
    const clerk = (window as Window & {
      Clerk?: { client?: { id?: string; signUp?: { id?: string } } };
    }).Clerk;
    return { clientId: clerk?.client?.id ?? "", signUpId: clerk?.client?.signUp?.id };
  });
}

function registrationEvidence(value: unknown, signUpId: string, email: string): Record<string, unknown> {
  if (!isObject(value) || value.object !== "sign_up_attempt" || value.id !== signUpId ||
      typeof value.email_address !== "string" || value.email_address.toLowerCase() !== email ||
      value.external_id !== null) {
    throw new Error("Clerk signup evidence does not match the browser attempt.");
  }
  return value;
}

function registrationUser(value: unknown, email: string): { id: string; createdAt: string } {
  const user = creationUser(value, email, null);
  if (!isObject(value) || !Array.isArray(value.email_addresses) ||
      !isObject(value.email_addresses[0]) || !isObject(value.email_addresses[0].verification) ||
      value.email_addresses[0].verification.object !== "verification_otp" ||
      value.email_addresses[0].verification.status !== "verified" ||
      value.email_addresses[0].verification.strategy !== "email_code") {
    throw new Error("Clerk email verification is not established.");
  }
  return user;
}

async function registerJournaledClerkUser(
  path: string, runId: string, instanceId: string, role: Role, secretKey: string,
  password: string, username: string, page: Page, endpoint: string,
): Promise<string> {
  refuseUnpreparedLiveTests();
  const { header, entries } = readLedger(path);
  if (header.runId !== runId || !/^ins_[a-zA-Z0-9]+$/.test(instanceId) ||
      !["band", "promoter", "venue"].includes(role) || !secretKey.trim() || !password || !username ||
      unresolvedOperations(entries).length !== 0 ||
      entries.some((entry) => (entry.kind === "clerk-creation" || entry.kind === "identity") && entry.role === role)) {
    throw new Error("Browser registration requires an approved, unresolved-free run.");
  }
  const email = `hm+clerk_test_${runId}_${role}@example.com`;
  if (header.protectedUsers.some((user) => user.email.toLowerCase() === email)) {
    throw new Error("Clerk fixture overlaps a protected identity.");
  }
  await assertClerkInstance(secretKey, instanceId);
  let release: (allowed: boolean) => void = () => undefined;
  const gate = new Promise<boolean>((resolve) => { release = resolve; });
  const hold = async (route: Route): Promise<void> => {
    if (await gate) await route.fallback();
    else await route.abort();
  };
  await page.route(endpoint, hold);
  let routeRemoved = false;
  try {
    await page.goto("/register");
    await page.waitForFunction(() => Boolean((window as Window & {
      Clerk?: { client?: { id?: string } };
    }).Clerk?.client?.id));
    const before = await browserClient(page);
    if (!CLERK_ID.test(before.clientId) || before.signUpId) {
      throw new Error("Browser Clerk client is unavailable or has an existing signup.");
    }
    const clientBefore = await clerkRequest(`/clients/${before.clientId}`, secretKey);
    if (!isObject(clientBefore) || clientBefore.object !== "client" || clientBefore.id !== before.clientId ||
        !Array.isArray(clientBefore.session_ids) || clientBefore.session_ids.length !== 0 ||
        clientBefore.sign_up_id !== null) {
      throw new Error("Browser Clerk client is not fresh.");
    }
    await page.getByLabel("Username").fill(username);
    await page.getByLabel("Account type").selectOption(role);
    await page.getByLabel("Email").fill(email);
    try {
      await page.getByLabel("Password").fill(password);
    } catch {
      throw new Error("Browser registration password entry failed.");
    }
    const operationId = randomUUID();
    const base = { kind: "clerk-creation" as const, operationId, runId, instanceId, role };
    appendLedger(path, { ...base, status: "started", startedAt: new Date().toISOString() });
    await page.getByRole("button", { name: "Join" }).click();
    await page.getByLabel("Verification code").waitFor({ state: "visible", timeout: 30_000 });
    const browser = await browserClient(page);
    if (browser.clientId !== before.clientId || !browser.signUpId || !CLERK_ID.test(browser.signUpId)) {
      throw new Error("Browser signup ID is unavailable or ambiguous.");
    }
    const client = await clerkRequest(`/clients/${browser.clientId}`, secretKey);
    if (!isObject(client) || client.object !== "client" || client.id !== browser.clientId ||
        client.sign_up_id !== browser.signUpId || !Array.isArray(client.session_ids) ||
        client.session_ids.length !== 0) {
      throw new Error("Clerk client does not identify this pending signup.");
    }
    const pending = registrationEvidence(
      await clerkRequest(`/sign_ups/${browser.signUpId}`, secretKey), browser.signUpId, email,
    );
    if (pending.status !== "missing_requirements" || pending.created_user_id !== null ||
        pending.created_session_id !== null || !Array.isArray(pending.unverified_fields) ||
        !pending.unverified_fields.includes("email_address")) {
      throw new Error("Clerk signup was not observed before completion.");
    }
    appendLedger(path, {
      ...base, status: "registration-started", clientId: browser.clientId,
      signUpId: browser.signUpId, recordedAt: new Date().toISOString(),
    });
    await page.getByLabel("Verification code").fill("424242");
    await page.getByRole("button", { name: "Verify email" }).click();
    let completed: Record<string, unknown>;
    const deadline = Date.now() + 30_000;
    for (;;) {
      completed = registrationEvidence(
        await clerkRequest(`/sign_ups/${browser.signUpId}`, secretKey), browser.signUpId, email,
      );
      if (completed.status === "complete") break;
      if (completed.status !== "missing_requirements" || Date.now() >= deadline) {
        throw new Error("Clerk signup completion is unavailable or ambiguous.");
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (typeof completed.created_user_id !== "string" || !USER.test(completed.created_user_id)) {
      throw new Error("Clerk signup returned no created user ID.");
    }
    appendLedger(path, {
      ...base, status: "registration-user-observed", userId: completed.created_user_id,
      recordedAt: new Date().toISOString(),
    });
    await assertClerkInstance(secretKey, instanceId);
    const user = registrationUser(await clerkRequest(`/users/${completed.created_user_id}`, secretKey), email);
    if (user.id !== completed.created_user_id) throw new Error("Clerk signup user does not match.");
    appendLedger(path, {
      ...base, status: "observed", userId: user.id, createdAt: user.createdAt,
      recordedAt: new Date().toISOString(), provenance: "unverified-registration-response",
      cleanupStatus: "blocked", cleanupOutcome: "not-attempted",
    });
    await assertClerkInstance(secretKey, instanceId);
    const reread = registrationUser(await clerkRequest(`/users/${user.id}`, secretKey), email);
    if (reread.id !== user.id || reread.createdAt !== user.createdAt) {
      throw new Error("Clerk signup read-back does not match.");
    }
    await assertClerkInstance(secretKey, instanceId);
    appendLedger(path, { kind: "identity", role, id: user.id, email });
    appendEntry(path, {
      ...base, status: "verified", userId: user.id, recordedAt: new Date().toISOString(),
      provenance: "browser-signup-and-readback", cleanupStatus: "pending", cleanupOutcome: "not-attempted",
    });
    await page.unroute(endpoint, hold);
    routeRemoved = true;
    release(true);
    return user.id;
  } finally {
    release(false);
    if (!routeRemoved) await page.unroute(endpoint, hold);
  }
}

async function assertClerkCleanupEligible(
  path: string, runId: string, instanceId: string, userId: string, secretKey: string,
): Promise<void> {
  refuseUnpreparedLiveTests();
  const { header, entries } = readLedger(path);
  const verified = entries.filter((entry) => entry.kind === "clerk-creation" &&
    entry.status === "verified" && entry.runId === runId && entry.instanceId === instanceId && entry.userId === userId);
  if (header.runId !== runId || verified.length !== 1 || unresolvedOperations(entries).length !== 0 ||
      header.protectedUsers.some((user) => user.id === userId) || !secretKey.trim()) {
    throw new Error("Clerk cleanup provenance is not verified.");
  }
  const entry = verified[0];
  if (entry.kind !== "clerk-creation" || entry.status !== "verified") throw new Error("Invalid creation evidence.");
  const email = `hm+clerk_test_${runId}_${entry.role}@example.com`;
  const observation = entries.find((candidate) => candidate.kind === "clerk-creation" &&
    candidate.status === "observed" && candidate.operationId === entry.operationId);
  if (!observation || observation.kind !== "clerk-creation" || observation.status !== "observed" ||
      header.protectedUsers.some((user) => user.email.toLowerCase() === email)) {
    throw new Error("Clerk cleanup provenance is incomplete.");
  }
  await assertClerkInstance(secretKey, instanceId);
  const registration = entries.find((candidate) => candidate.kind === "clerk-creation" &&
    candidate.status === "registration-started" && candidate.operationId === entry.operationId);
  if (entry.provenance === "browser-signup-and-readback") {
    if (!registration || registration.kind !== "clerk-creation" || registration.status !== "registration-started") {
      throw new Error("Clerk signup evidence is missing.");
    }
    const signup = registrationEvidence(
      await clerkRequest(`/sign_ups/${registration.signUpId}`, secretKey), registration.signUpId, email,
    );
    if (signup.status !== "complete" || signup.created_user_id !== userId) {
      throw new Error("Clerk signup no longer matches the cleanup identity.");
    }
  }
  const payload = await clerkRequest(`/users/${userId}`, secretKey);
  const user = entry.provenance === "browser-signup-and-readback"
    ? registrationUser(payload, email)
    : creationUser(payload, email, `harmonise_${runId}_${entry.operationId}`);
  if (user.id !== userId || user.createdAt !== observation.createdAt) {
    throw new Error("Clerk cleanup identity does not match.");
  }
  await assertClerkInstance(secretKey, instanceId);
}

export { appendLedger, assertClerkCleanupEligible, assertExistingTestIdentity, createJournaledClerkUser, createLedger, readLedger, registerJournaledClerkUser, unresolvedOperations, validateLedgerData, EXISTING_TEST_IDENTITY };
export type { ClerkCreation, Entry, ExistingTestIdentityEvidence, Header };
