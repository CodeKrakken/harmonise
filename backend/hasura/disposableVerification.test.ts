// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { verifyDisposableIsolation } from "./disposableVerification";
import { createNeonBranchReader } from "./neonControlPlane";
import { createClerkFixtureReader, createClerkInstanceReader, createClerkUsersReader } from "./clerkFixtureReader";
import { refuseUnpreparedLiveTests } from "./isolatedTestGuard";
import type { Approval, VerificationReaders } from "./disposableVerification";
import type { Entry, Header } from "./disposableLedger";

vi.mock("./isolatedTestGuard", () => ({ refuseUnpreparedLiveTests: vi.fn() }));

const runId = "0123456789abcdef0123456789abcdef";
const db = { project: "separate-project", branch: "br-disposable", database: "neondb", role: "harmonise_test_runtime" as const };
const users = [
  { id: "user_existing1", email: "one@example.test" },
  { id: "user_existing2", email: "two@example.test" },
  { id: "user_existing3", email: "three@example.test" },
];
const header: Header = {
  kind: "run", runId, approvalId: "b5a1552e-c082-407a-b109-b8415c194971",
  target: { project: db.project, branch: db.branch, database: db.database, hasuraHost: "disposable.example.test", metadataDatabase: "metadata" },
  baselineCapturedAt: "2025-01-01T00:00:00Z", baselineComplete: true, protectedUsers: users,
};
const entries: Entry[] = (["band", "promoter", "venue"] as const).map((role) => ({
  kind: "identity", role, id: `user_${role}`, email: `hm+clerk_test_${runId}_${role}@example.com`,
}));
const approval: Approval = {
  confirmation: "YES_DISPOSABLE_ONLY", runId, approvalId: header.approvalId, database: db,
  origin: { kind: "schema-only-project", reviewedSchemaOnly: true },
  hasuraInstanceId: "disposable", protectedHasuraInstanceId: "shared",
  clerkInstanceId: "development",
  privileges: [
    { object: "public.events", privilege: "SELECT", allowed: true },
    { object: "public.events", privilege: "DELETE", allowed: false },
  ],
};

function readers(): VerificationReaders {
  const relations = ["public.user_accounts", "public.profiles", "public.band_profiles",
    "public.promoter_profiles", "public.venue_profiles", "public.events", "public.performance_slots",
    "public.gig_applications", "public.confirmed_bookings", "public.venue_availability",
    "public.venue_booking_requests", "public.reviews", "public.ticket_types",
    "public.ticketing_grants", "public.ticket_reservations"];
  return {
    database: vi.fn(async () => db),
    branch: vi.fn(async () => ({ project: db.project, branch: db.branch, parent: null })),
    hasura: vi.fn(async () => ({
      instanceId: "disposable", sourceName: "default", source: db,
      metadataProject: db.project, metadataBranch: db.branch, metadataDatabase: "metadata",
    })),
    runtime: vi.fn(async () => ({
      role: "harmonise_test_runtime", superuser: false, createRole: false,
      createDatabase: false, bypassRls: false, ownsApplicationObjects: false,
      reachableRoles: ["harmonise_test_runtime"], privileges: approval.privileges,
    })),
    clerkInstance: vi.fn(async () => ({ id: "development", development: true })),
    clerkUsers: vi.fn(async () => ({
      users: [...users.map((user) => ({ id: user.id, emails: [user.email] })),
        ...entries.map((entry) => {
          if (entry.kind !== "identity") throw new Error("Invalid test fixture.");
          return { id: entry.id, emails: [entry.email] };
        })],
      next: null,
    })),
    clerkFixture: vi.fn(async (email) => {
      const fixture = entries.find((entry) => entry.kind === "identity" && entry.email === email);
      if (!fixture || fixture.kind !== "identity") throw new Error("Invalid test fixture.");
      return { id: fixture.id, emails: [fixture.email], primaryEmail: fixture.email };
    }),
    inventory: vi.fn(async () => ({ relations, counts: Object.fromEntries(relations.map((name) => [name, 0])) })),
  };
}

describe("disposable verification interfaces", () => {
  it("stops before invoking any reader when the live guard refuses", async () => {
    const source = readers();
    vi.mocked(refuseUnpreparedLiveTests).mockImplementationOnce(() => { throw new Error("Live tests are disabled."); });
    await expect(verifyDisposableIsolation(approval, { header, entries }, source)).rejects.toThrow(/disabled/);
    expect(source.branch).not.toHaveBeenCalled();
    expect(source.database).not.toHaveBeenCalled();
    expect(source.hasura).not.toHaveBeenCalled();
  });

  it("does not authorize caller-supplied matching observations", async () => {
    await expect(verifyDisposableIsolation(approval, { header, entries }, readers()))
      .rejects.toThrow(/Hasura instance identity and metadata storage remain unverified/);
  });

  it("uses Neon control-plane branch evidence in the existing verifier", async () => {
    const source = readers();
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith("/databases")) {
        return Response.json({ databases: [{ id: 1, branch_id: db.branch, name: db.database }] });
      }
      if (path.endsWith(`/branches/${db.branch}`)) {
        return Response.json({ branch: { id: db.branch, project_id: db.project } });
      }
      return Response.json({ project: { id: db.project } });
    });
    source.branch = createNeonBranchReader(db, approval.origin, "test-secret", fetcher);
    await expect(verifyDisposableIsolation(approval, { header, entries }, source))
      .rejects.toThrow(/Hasura instance identity and metadata storage remain unverified/);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("uses authenticated fixture lookups without authorizing the unresolved Hasura target", async () => {
    const source = readers();
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const email = new URL(String(input)).searchParams.get("email_address");
      const fixture = entries.find((entry) => entry.kind === "identity" && entry.email === email);
      if (!fixture || fixture.kind !== "identity") throw new Error("Unexpected test fixture.");
      return Response.json([{
        object: "user", id: fixture.id, primary_email_address_id: "idn_1",
        email_addresses: [{ object: "email_address", id: "idn_1", email_address: fixture.email }],
      }]);
    });
    source.clerkFixture = createClerkFixtureReader("test-secret", fetcher);
    await expect(verifyDisposableIsolation(approval, { header, entries }, source))
      .rejects.toThrow(/Hasura instance identity and metadata storage remain unverified/);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("compares authenticated instance, inventory and fixture responses, but does not authorize an unstable inventory", async () => {
    const source = readers();
    const identities = [...users, ...entries.filter((entry) => entry.kind === "identity")];
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      if (url.pathname === "/v1/instance") {
        return Response.json({ object: "instance", id: approval.clerkInstanceId, environment_type: "development" });
      }
      const email = url.searchParams.get("email_address");
      return Response.json(identities.filter((identity) => !email || identity.email === email).map((identity) => ({
        object: "user", id: identity.id, primary_email_address_id: "idn_1",
        email_addresses: [{ object: "email_address", id: "idn_1", email_address: identity.email }],
      })));
    });
    source.clerkInstance = createClerkInstanceReader("test-secret", fetcher);
    source.clerkUsers = createClerkUsersReader("test-secret", fetcher);
    source.clerkFixture = createClerkFixtureReader("test-secret", fetcher);
    await expect(verifyDisposableIsolation(approval, { header, entries }, source))
      .rejects.toThrow(/Clerk inventory stability remains unverified/);
    expect(fetcher).toHaveBeenCalledTimes(5);
  });

  it("rejects a wrong or production authenticated Clerk instance before enumerating users", async () => {
    for (const instance of [
      { object: "instance", id: "wrong", environment_type: "development" },
      { object: "instance", id: approval.clerkInstanceId, environment_type: "production" },
    ]) {
      const source = readers();
      const fetcher = vi.fn<typeof fetch>(async () => Response.json(instance));
      source.clerkInstance = createClerkInstanceReader("test-secret", fetcher);
      await expect(verifyDisposableIsolation(approval, { header, entries }, source)).rejects.toThrow(/Clerk Development/);
      expect(source.clerkUsers).not.toHaveBeenCalled();
    }
  });

  it("rejects mismatched fixture lookups before reading the inventory", async () => {
    const source = readers();
    source.clerkFixture = async (email) => ({ id: users[0].id, emails: [email], primaryEmail: email });
    await expect(verifyDisposableIsolation(approval, { header, entries }, source))
      .rejects.toThrow(/fixture lookup/);
    expect(source.inventory).not.toHaveBeenCalled();
  });

  it("rejects wrong or production Clerk observations before user lookup", async () => {
    for (const observation of [
      { id: "other-instance", development: true },
      { id: approval.clerkInstanceId, development: false },
    ]) {
      const source = readers();
      source.clerkInstance = async () => observation;
      await expect(verifyDisposableIsolation(approval, { header, entries }, source)).rejects.toThrow(/Clerk Development/);
      expect(source.clerkUsers).not.toHaveBeenCalled();
      expect(source.clerkFixture).not.toHaveBeenCalled();
    }
  });

  it("rejects missing approval before invoking any reader", async () => {
    const source = readers();
    await expect(verifyDisposableIsolation({ ...approval, confirmation: "" }, { header, entries }, source)).rejects.toThrow();
    expect(source.database).not.toHaveBeenCalled();
  });

  it("rejects source drift, permissive roles, nonempty data and unexpected users", async () => {
    const badSource = readers();
    badSource.hasura = async () => ({
      instanceId: "disposable", sourceName: "default", source: { ...db, branch: "br-shy-flower-bjkkupp1" },
      metadataProject: db.project, metadataBranch: db.branch, metadataDatabase: "metadata",
    });

    await expect(verifyDisposableIsolation(approval, { header, entries }, badSource)).rejects.toThrow();
    const badRole = readers();
    const role = await badRole.runtime();
    badRole.runtime = async () => ({ ...role, superuser: true });
    await expect(verifyDisposableIsolation(approval, { header, entries }, badRole)).rejects.toThrow();
    const nonempty = readers();
    const inventory = await nonempty.inventory();
    nonempty.inventory = async () => ({ ...inventory, counts: { ...inventory.counts, "public.events": 1 } });
    await expect(verifyDisposableIsolation(approval, { header, entries }, nonempty)).rejects.toThrow();
    const extraUser = readers();
    const page = await extraUser.clerkUsers(null);
    extraUser.clerkUsers = async () => ({ ...page, users: [...page.users, { id: "user_unknown", emails: ["x@example.test"] }] });
    await expect(verifyDisposableIsolation(approval, { header, entries }, extraUser)).rejects.toThrow();
  });

  it("rejects a wrong Hasura instance or shared metadata database", async () => {
    for (const changes of [
      { instanceId: "shared" },
      { metadataDatabase: db.database },
      { metadataBranch: "br-shy-flower-bjkkupp1" },
    ]) {
      const source = readers();
      const hasura = await source.hasura();
      source.hasura = async () => ({ ...hasura, ...changes });
      await expect(verifyDisposableIsolation(approval, { header, entries }, source)).rejects.toThrow(/Hasura/);
    }
  });

  it("rejects incomplete or looping user inventories", async () => {
    const source = readers();
    source.clerkUsers = async () => ({ users: [], next: "same" });
    await expect(verifyDisposableIsolation(approval, { header, entries }, source)).rejects.toThrow(/pagination/);
    await expect(verifyDisposableIsolation(approval, { header, entries: entries.slice(0, 2) }, readers())).rejects.toThrow();
    const missing = readers();
    const page = await missing.clerkUsers(null);
    missing.clerkUsers = async () => ({ users: page.users.slice(1), next: null });
    await expect(verifyDisposableIsolation(approval, { header, entries }, missing)).rejects.toThrow(/baseline/);
    const duplicates = readers();
    duplicates.clerkUsers = async (cursor) => cursor === null
      ? { users: page.users, next: "next" }
      : { users: [page.users[0]], next: null };
    await expect(verifyDisposableIsolation(approval, { header, entries }, duplicates)).rejects.toThrow(/inventory/);
  });

  it("rejects incomplete inventory pages and invalid or mismatched user evidence", async () => {
    const invalidPage = readers();
    vi.spyOn(invalidPage, "clerkUsers").mockResolvedValueOnce(JSON.parse('{"users":null,"next":null}'));
    await expect(verifyDisposableIsolation(approval, { header, entries }, invalidPage))
      .rejects.toThrow("Clerk user inventory is incomplete.");

    const malformed = readers();
    const page = await malformed.clerkUsers(null);
    malformed.clerkUsers = async () => ({
      ...page,
      users: [...page.users, { id: "invalid-id", emails: ["x@example.test"] }],
    });
    await expect(verifyDisposableIsolation(approval, { header, entries }, malformed))
      .rejects.toThrow("Clerk user inventory is invalid.");

    const wrongEmail = readers();
    wrongEmail.clerkUsers = async () => ({
      ...page,
      users: page.users.map((user) => user.id === "user_band"
        ? { ...user, emails: ["wrong@example.test"] }
        : user),
    });
    await expect(verifyDisposableIsolation(approval, { header, entries }, wrongEmail))
      .rejects.toThrow("Disposable Clerk identity does not match the ledger.");
  });

  it("refuses runtime privileges that do not match the approved policy", async () => {
    const source = readers();
    const runtime = await source.runtime();
    source.runtime = async () => ({
      ...runtime,
      privileges: runtime.privileges.map((entry) => ({ ...entry, allowed: true })),
    });
    await expect(verifyDisposableIsolation(approval, { header, entries }, source))
      .rejects.toThrow("Runtime privilege evidence does not match the reviewed policy.");
    expect(source.clerkInstance).not.toHaveBeenCalled();
  });

  it("does not continue when a fixture operation has an unresolved outcome", async () => {
    const source = readers();
    const pending: Entry = {
      kind: "operation",
      id: "e8f610a7-322f-48f6-8ca6-315b568bc01e",
      action: "publish",
      status: "started",
      records: [],
    };
    await expect(verifyDisposableIsolation(approval, { header, entries: [...entries, pending] }, source))
      .rejects.toThrow("Unresolved fixture operations require reconciliation.");
    expect(source.branch).not.toHaveBeenCalled();
  });

  it("stops if a cursor user disappears before the next page", async () => {
    const source = readers();
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      if (new URL(String(input)).searchParams.has("starting_after")) {
        return Response.json({}, { status: 422 });
      }
      return Response.json(Array.from({ length: 100 }, (_, index) => ({
        object: "user", id: `user_page${index}`, primary_email_address_id: "idn_1",
        email_addresses: [{ object: "email_address", id: "idn_1", email_address: `user${index}@example.test` }],
      })));
    });
    source.clerkUsers = createClerkUsersReader("test-secret", fetcher);
    await expect(verifyDisposableIsolation(approval, { header, entries }, source)).rejects.toThrow("(422)");
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(source.clerkFixture).not.toHaveBeenCalled();
  });

  it("does not authorize an inventory with absent or caller-supplied inconsistent counts", async () => {
    for (const suppliedCount of [undefined, 1, 999]) {
      const source = readers();
      const page = await source.clerkUsers(null);
      source.clerkUsers = async () => ({ ...page, totalCount: suppliedCount });
      await expect(verifyDisposableIsolation(approval, { header, entries }, source))
        .rejects.toThrow(/Clerk inventory stability remains unverified/);
    }
  });

  it("stops before querying other services if the database identity fails", async () => {
    const source = readers();
    source.database = async () => ({ ...db, branch: "br-shy-flower-bjkkupp1" });
    await expect(verifyDisposableIsolation(approval, { header, entries }, source)).rejects.toThrow();
    expect(source.hasura).not.toHaveBeenCalled();
    expect(source.clerkInstance).not.toHaveBeenCalled();
  });

  it("verifies the control-plane branch before invoking the database reader", async () => {
    const source = readers();
    source.branch = vi.fn(async () => ({ project: db.project, branch: "br-other", parent: null }));
    await expect(verifyDisposableIsolation(approval, { header, entries }, source)).rejects.toThrow(/branch identity/);
    expect(source.database).not.toHaveBeenCalled();
    expect(source.hasura).not.toHaveBeenCalled();

    source.branch = vi.fn(async () => { throw new Error("Neon access denied."); });
    await expect(verifyDisposableIsolation(approval, { header, entries }, source)).rejects.toThrow("Neon access denied.");
    expect(source.database).not.toHaveBeenCalled();
  });

  it("rejects a mismatched parent and an owner target before reading the database", async () => {
    const source = readers();
    const parentApproval: Approval = {
      ...approval, origin: {
        kind: "empty-parent", parentProject: db.project, parentBranch: "br-parent", reviewedEmpty: true,
      },
    };
    source.branch = vi.fn(async () => ({ project: db.project, branch: db.branch, parent: "br-other" }));
    await expect(verifyDisposableIsolation(parentApproval, { header, entries }, source))
      .rejects.toThrow(/branch identity/);
    expect(source.database).not.toHaveBeenCalled();
    await expect(verifyDisposableIsolation({
      ...approval, database: { ...db, role: "neondb_owner" },
    }, { header, entries }, source)).rejects.toThrow(/approval/);
    expect(source.database).not.toHaveBeenCalled();
  });

  it("rejects ledger identities overlapping protected users", async () => {
    const bad: Entry[] = [
      { kind: "identity", role: "band", id: users[0].id, email: `hm+clerk_test_${runId}_band@example.com` },
      ...entries.slice(1),
    ];
    await expect(verifyDisposableIsolation(approval, { header, entries: bad }, readers())).rejects.toThrow();
  });
});
