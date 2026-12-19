// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  assertMatchingDatabaseIdentity, assertDisposableOrigin, assertEmptyApplicationRelations,
} from "./disposableTarget";
import type { DatabaseTarget } from "./disposableTarget";

const target: DatabaseTarget = {
  project: "snowy-frog-04228173",
  branch: "br-disposable-123",
  database: "neondb",
  role: "harmonise_test_runtime",
};

describe("disposable target checks", () => {
  it("compares the observed database identity with the approved target", () => {
    expect(() => assertMatchingDatabaseIdentity(target, { ...target })).not.toThrow();
    for (const observed of [
      { ...target, project: "production" },
      { ...target, branch: "br-shy-flower-bjkkupp1" },
      { ...target, database: "other" },
      { ...target, role: "neondb_owner" as const },
    ]) expect(() => assertMatchingDatabaseIdentity(target, observed)).toThrow();
    expect(() => assertMatchingDatabaseIdentity(
      { ...target, branch: "br-shy-flower-bjkkupp1" },
      { ...target, branch: "br-shy-flower-bjkkupp1" },
    )).toThrow();
  });

  it("rejects a shared parent and an unattested or non-separate project", () => {
    expect(() => assertDisposableOrigin(target, {
      kind: "empty-parent", parentProject: target.project,
      parentBranch: "br-clean-parent", reviewedEmpty: true,
    })).not.toThrow();
    expect(() => assertDisposableOrigin(target, {
      kind: "empty-parent", parentProject: target.project,
      parentBranch: "br-shy-flower-bjkkupp1", reviewedEmpty: true,
    })).toThrow();
    expect(() => assertDisposableOrigin(target, {
      kind: "empty-parent", parentProject: target.project,
      parentBranch: "br-clean-parent", reviewedEmpty: false,
    })).toThrow();
    expect(() => assertDisposableOrigin(target, {
      kind: "schema-only-project", reviewedSchemaOnly: true,
    })).toThrow();
    expect(() => assertDisposableOrigin({ ...target, project: "separate-project" }, {
      kind: "schema-only-project", reviewedSchemaOnly: true,
    })).not.toThrow();
  });

  it("rejects a disposable branch used as its own parent or a parent from another project", () => {
    for (const origin of [
      { kind: "empty-parent" as const, parentProject: target.project, parentBranch: target.branch, reviewedEmpty: true },
      { kind: "empty-parent" as const, parentProject: "other-project", parentBranch: "br-clean-parent", reviewedEmpty: true },
    ]) expect(() => assertDisposableOrigin(target, origin)).toThrow();
  });

  it("rejects nonempty and incomplete relation inventories", () => {
    const relations = ["public.user_accounts", "public.profiles", "public.band_profiles",
      "public.promoter_profiles", "public.venue_profiles", "public.events",
      "public.performance_slots", "public.gig_applications", "public.confirmed_bookings",
      "public.venue_availability", "public.venue_booking_requests", "public.reviews",
      "public.ticket_types", "public.ticketing_grants", "public.ticket_reservations"];
    const counts = Object.fromEntries(relations.map((name) => [name, 0]));
    expect(() => assertEmptyApplicationRelations(relations, counts)).not.toThrow();
    expect(() => assertEmptyApplicationRelations(relations, { ...counts, "public.events": 1 })).toThrow();
    expect(() => assertEmptyApplicationRelations(relations, { ...counts, "public.ticket_reservations": 1 })).toThrow();
    expect(() => assertEmptyApplicationRelations(relations.slice(1), counts)).toThrow();
    expect(() => assertEmptyApplicationRelations(relations, { ...counts, "public.extra": 0 })).toThrow();
    expect(() => assertEmptyApplicationRelations(
      [...relations.slice(0, -1), relations[0]], counts,
    )).toThrow();
    expect(() => assertEmptyApplicationRelations([...relations, "public.extra"],
      { ...counts, "public.extra": 0 })).toThrow();
  });
});
