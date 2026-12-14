import { assertDisposableOrigin, assertEmptyApplicationRelations, assertMatchingDatabaseIdentity } from "./disposableTarget";
import type { BranchOrigin, DatabaseTarget } from "./disposableTarget";
import { unresolvedOperations, validateLedgerData } from "./disposableLedger";
import type { Entry, Header } from "./disposableLedger";
import { refuseUnpreparedLiveTests } from "./isolatedTestGuard";

type User = { id: string; emails: string[] };
type Privilege = { object: string; privilege: string; allowed: boolean };
type Approval = {
  confirmation: string;
  runId: string;
  approvalId: string;
  database: DatabaseTarget;
  origin: BranchOrigin;
  hasuraInstanceId: string;
  protectedHasuraInstanceId: string;
  clerkInstanceId: string;
  privileges: Privilege[];
};
type VerificationReaders = {
  database(): Promise<DatabaseTarget>;
  branch(): Promise<{ project: string; branch: string; parent: string | null }>;
  hasura(): Promise<{
    instanceId: string;
    sourceName: string;
    source: DatabaseTarget;
    metadataProject: string;
    metadataBranch: string;
    metadataDatabase: string;
  }>;
  runtime(): Promise<{
    role: string;
    superuser: boolean;
    createRole: boolean;
    createDatabase: boolean;
    bypassRls: boolean;
    ownsApplicationObjects: boolean;
    reachableRoles: string[];
    privileges: Privilege[];
  }>;
  clerkInstance(): Promise<{ id: string; development: boolean }>;
  clerkUsers(cursor: string | null): Promise<{ users: User[]; next: string | null }>;
  clerkFixture(email: string): Promise<User & { primaryEmail: string }>;
  inventory(): Promise<{ relations: string[]; counts: Record<string, number> }>;
};

function privilegeKey(value: Privilege): string {
  return `${value.object}\0${value.privilege}`;
}

function checkPrivileges(expected: Privilege[], observed: Privilege[]): void {
  if (expected.length === 0 || !expected.some((value) => value.allowed) ||
      !expected.some((value) => !value.allowed) ||
      new Set(expected.map(privilegeKey)).size !== expected.length ||
      new Set(observed.map(privilegeKey)).size !== observed.length ||
      expected.length !== observed.length ||
      expected.some((value) => !observed.some((actual) =>
        privilegeKey(value) === privilegeKey(actual) && value.allowed === actual.allowed))) {
    throw new Error("Runtime privilege evidence does not match the reviewed policy.");
  }
}

async function allUsers(reader: VerificationReaders["clerkUsers"]): Promise<User[]> {
  const users: User[] = [];
  const cursors = new Set<string>();
  let cursor: string | null = null;
  do {
    const page = await reader(cursor);
    if (!Array.isArray(page.users) || (page.next !== null && typeof page.next !== "string")) {
      throw new Error("Clerk user inventory is incomplete.");
    }
    users.push(...page.users);
    cursor = page.next;
    if (cursor !== null) {
      if (!cursor || cursors.has(cursor) || cursors.size >= 10000) {
        throw new Error("Clerk user pagination did not complete.");
      }
      cursors.add(cursor);
    }
  } while (cursor !== null);
  return users;
}

function checkUsers(header: Header, entries: Entry[], users: User[]): void {
  const fixtures = entries.filter((entry) => entry.kind === "identity");
  if (fixtures.length !== 3 || new Set(fixtures.map((entry) => entry.role)).size !== 3 ||
      new Set(users.map((user) => user.id)).size !== users.length) {
    throw new Error("Disposable identities or Clerk inventory are incomplete.");
  }
  const baseline = new Set(header.protectedUsers.map((user) => `${user.id}\0${user.email.toLowerCase()}`));
  const observed = new Set<string>();
  for (const user of users) {
    if (!/^user_[A-Za-z0-9]+$/.test(user.id) || !Array.isArray(user.emails) ||
        user.emails.length === 0 || user.emails.some((email) =>
          typeof email !== "string" || !/^[^\s@]+@[^\s@]+$/.test(email))) {
      throw new Error("Clerk user inventory is invalid.");
    }
    const fixture = fixtures.find((entry) => entry.id === user.id);
    if (fixture) {
      if (user.emails.length !== 1 || user.emails[0].toLowerCase() !== fixture.email.toLowerCase()) {
        throw new Error("Disposable Clerk identity does not match the ledger.");
      }
    } else {
      for (const email of user.emails) observed.add(`${user.id}\0${email.toLowerCase()}`);
    }
  }
  if (fixtures.some((fixture) => !users.some((user) => user.id === fixture.id)) ||
      baseline.size !== observed.size || [...baseline].some((item) => !observed.has(item))) {
    throw new Error("Clerk protected baseline or disposable identities do not match.");
  }
}

async function verifyDisposableIsolation(
  approval: Approval,
  ledger: { header: Header; entries: Entry[] },
  readers: VerificationReaders,
): Promise<void> {
  refuseUnpreparedLiveTests();
  validateLedgerData(ledger.header, ledger.entries);
  if (approval.confirmation !== "YES_DISPOSABLE_ONLY" || approval.runId !== ledger.header.runId ||
      approval.approvalId !== ledger.header.approvalId ||
      approval.database.role !== "harmonise_test_runtime" ||
      approval.database.project !== ledger.header.target.project ||
      approval.database.branch !== ledger.header.target.branch ||
      approval.database.database !== ledger.header.target.database ||
      !approval.hasuraInstanceId || !approval.protectedHasuraInstanceId ||
      approval.hasuraInstanceId === approval.protectedHasuraInstanceId || !approval.clerkInstanceId) {
    throw new Error("Disposable run approval is incomplete.");
  }
  if (unresolvedOperations(ledger.entries).length > 0) {
    throw new Error("Unresolved fixture operations require reconciliation.");
  }
  assertDisposableOrigin(approval.database, approval.origin);
  const branch = await readers.branch();
  if (branch.project !== approval.database.project || branch.branch !== approval.database.branch ||
      (approval.origin.kind === "empty-parent" && branch.parent !== approval.origin.parentBranch)) {
    throw new Error("Control-plane branch identity does not match.");
  }
  const db = await readers.database();
  assertMatchingDatabaseIdentity(approval.database, db);
  const hasura = await readers.hasura();
  if (hasura.instanceId !== approval.hasuraInstanceId || hasura.sourceName !== "default" ||
      hasura.metadataProject !== db.project || hasura.metadataBranch !== db.branch ||
      hasura.metadataDatabase !== ledger.header.target.metadataDatabase ||
      hasura.metadataDatabase === db.database) {
    throw new Error("Hasura instance or metadata storage does not match.");
  }
  assertMatchingDatabaseIdentity(approval.database, hasura.source);
  const runtime = await readers.runtime();
  if (runtime.role !== "harmonise_test_runtime" || runtime.superuser !== false ||
      runtime.createRole !== false || runtime.createDatabase !== false ||
      runtime.bypassRls !== false || runtime.ownsApplicationObjects !== false ||
      runtime.reachableRoles.length !== 1 || runtime.reachableRoles[0] !== runtime.role) {
    throw new Error("Runtime role is not restricted.");
  }
  checkPrivileges(approval.privileges, runtime.privileges);
  const clerk = await readers.clerkInstance();
  if (clerk.id !== approval.clerkInstanceId || clerk.development !== true) {
    throw new Error("Clerk Development instance is not verified.");
  }
  const users = await allUsers(readers.clerkUsers);
  checkUsers(ledger.header, ledger.entries, users);
  const fixtures = ledger.entries.filter((entry) => entry.kind === "identity");
  for (const fixture of fixtures) {
    const observed = await readers.clerkFixture(fixture.email);
    const inventoried = users.find((user) => user.id === fixture.id);
    if (!inventoried || observed.id !== fixture.id || typeof observed.primaryEmail !== "string" ||
        !Array.isArray(observed.emails) || observed.emails.some((email) => typeof email !== "string") ||
        observed.primaryEmail.toLowerCase() !== fixture.email.toLowerCase() ||
        observed.emails.length !== 1 ||
        observed.emails[0].toLowerCase() !== fixture.email.toLowerCase() ||
        inventoried.emails.length !== 1 ||
        inventoried.emails[0].toLowerCase() !== observed.emails[0].toLowerCase()) {
      throw new Error("Clerk fixture lookup does not match the protected inventory.");
    }
  }
  const inventory = await readers.inventory();
  assertEmptyApplicationRelations(inventory.relations, inventory.counts);
  throw new Error("Hasura instance identity and metadata storage remain unverified. Clerk inventory stability remains unverified.");
}

export { verifyDisposableIsolation };
export type { Approval, Privilege, User, VerificationReaders };
