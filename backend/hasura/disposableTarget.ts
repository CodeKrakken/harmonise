type DatabaseTarget = {
  project: string;
  branch: string;
  database: string;
  role: "harmonise_test_runtime" | "neondb_owner";
};

const SHARED_BRANCH = "br-shy-flower-bjkkupp1";
const SHARED_PROJECT = "snowy-frog-04228173";

function assertMatchingDatabaseIdentity(expected: DatabaseTarget, observed: DatabaseTarget): void {
  if (!/^[-a-z0-9]+$/.test(expected.project) ||
      !/^br-[-a-z0-9]+$/.test(expected.branch) ||
      expected.branch === SHARED_BRANCH ||
      !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(expected.database) ||
      !["harmonise_test_runtime", "neondb_owner"].includes(expected.role) ||
      expected.project !== observed.project ||
      expected.branch !== observed.branch ||
      expected.database !== observed.database ||
      expected.role !== observed.role) {
    throw new Error("Disposable database identity could not be verified.");
  }
}

type BranchOrigin =
  | { kind: "empty-parent"; parentProject: string; parentBranch: string; reviewedEmpty: boolean }
  | { kind: "schema-only-project"; reviewedSchemaOnly: boolean };

function assertDisposableOrigin(target: DatabaseTarget, origin: BranchOrigin): void {
  if (origin.kind === "empty-parent") {
    if (!origin.reviewedEmpty || origin.parentProject !== target.project ||
        !/^br-[-a-z0-9]+$/.test(origin.parentBranch) ||
        origin.parentBranch === SHARED_BRANCH || origin.parentBranch === target.branch) {
      throw new Error("An independently verified empty parent branch is required.");
    }
  } else if (origin.kind === "schema-only-project") {
    if (!origin.reviewedSchemaOnly || target.project === SHARED_PROJECT) {
      throw new Error("A separate schema-only project is required.");
    }
  } else {
    throw new Error("Disposable branch origin is invalid.");
  }
}

function assertEmptyApplicationRelations(
  catalogRelations: readonly string[],
  rowCounts: Readonly<Record<string, number>>,
): void {
  const required = [
    "public.user_accounts", "public.profiles", "public.band_profiles",
    "public.promoter_profiles", "public.venue_profiles", "public.events",
    "public.performance_slots", "public.gig_applications", "public.confirmed_bookings",
    "public.venue_availability", "public.venue_booking_requests", "public.reviews",
    "public.ticket_types", "public.ticketing_grants", "public.ticket_reservations",
  ];
  if (catalogRelations.length !== required.length ||
      required.some((name) => !catalogRelations.includes(name)) ||
      new Set(catalogRelations).size !== catalogRelations.length ||
      Object.keys(rowCounts).length !== catalogRelations.length ||
      catalogRelations.some((name) =>
        !/^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$/.test(name) ||
        !Object.hasOwn(rowCounts, name) || rowCounts[name] !== 0,
      )) {
    throw new Error("The disposable database is not verified empty.");
  }
}

export { assertMatchingDatabaseIdentity, assertDisposableOrigin, assertEmptyApplicationRelations };
export type { BranchOrigin, DatabaseTarget };
