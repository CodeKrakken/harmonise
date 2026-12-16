import { describe, expect, it } from "vitest";
import { cleanupPlan, recordForRun, assertSafeMarketplaceAction, beginMarketplaceOperation,
  reconciliation, incompleteCleanup } from "./marketplaceRun";

const runId = "11111111-1111-4111-8111-111111111111";

describe("run-scoped marketplace cleanup", () => {
  it("refuses existing or unowned record IDs", () => {
    const existing = recordForRun("different-run", "events", "22222222-2222-4222-8222-222222222222");
    expect(() => cleanupPlan(runId, [existing])).toThrow(/provenance/);
  });

  it("refuses records without current-run provenance", () => {
    expect(() => cleanupPlan(runId, [{
      table: "gig_applications",
      id: "33333333-3333-4333-8333-333333333333",
      parents: [],
      runId: "",
      createdBy: "current-run",
    }])).toThrow(/provenance|run ID/);
  });

  it("requires non-empty run and record IDs", () => {
    expect(() => recordForRun(" ", "events", "id")).toThrow(/current-run ID/);
    expect(() => recordForRun(runId, "events", " ")).toThrow(/record ID/);
    expect(() => cleanupPlan(" ", [])).toThrow(/current-run ID/);
    expect(cleanupPlan(runId, [])).toEqual([]);
  });

  it("does not authorize cleanup from caller-asserted dependent records", () => {
    const event = recordForRun(runId, "events", "44444444-4444-4444-8444-444444444444");
    const slot = recordForRun(runId, "performance_slots", "55555555-5555-4555-8555-555555555555", [event.id]);
    const application = recordForRun(runId, "gig_applications", "66666666-6666-4666-8666-666666666666", [event.id, slot.id]);
    const booking = recordForRun(runId, "confirmed_bookings", "77777777-7777-4777-8777-777777777777", [application.id, event.id]);
    const request = recordForRun(runId, "venue_booking_requests", "88888888-8888-4888-8888-888888888888", [event.id]);
    expect(() => cleanupPlan(runId, [event, slot, application, booking, request]))
      .toThrow(/verified persisted provenance/);
    expect(incompleteCleanup(runId, [event], []).blocked).toBe(true);
  });

  it("refuses interrupted runs and missing parent provenance", () => {
    expect(() => cleanupPlan(runId, [], [{ operation: "unresolved" }])).toThrow(/Interrupted|reconciliation/);
    const orphan = recordForRun(runId, "gig_applications", "99999999-9999-4999-8999-999999999999", ["missing-parent"]);
    expect(() => cleanupPlan(runId, [orphan])).toThrow(/provenance/);
  });

  it("makes profile updates and account deletion unavailable", () => {
    expect(() => assertSafeMarketplaceAction("profile_update")).toThrow(/unavailable/i);
    expect(() => assertSafeMarketplaceAction("account_delete")).toThrow(/unavailable/i);
    expect(() => assertSafeMarketplaceAction("marketplace_mutation")).not.toThrow();
  });

  it("validates operation identifiers and keys", () => {
    expect(() => beginMarketplaceOperation(" ", "publish", new Set())).toThrow(/current-run ID/);
    expect(() => beginMarketplaceOperation(runId, " ", new Set())).toThrow(/operation key/);
    expect(() => reconciliation(" ", "confirmed-applied")).toThrow(/operation ID/);
    expect(reconciliation("operation", "manual-review")).toEqual({
      operationId: "operation",
      status: "manual-review",
      reason: "Read-only reconciliation was inconclusive.",
    });
  });

  it.each([
    "publish", "edit", "complete", "cancel", "apply", "invite",
    "respond_invitation", "decline_applications", "save_venue_availability",
    "request_venue", "respond_venue",
  ] as const)("supports and requires journaling for %s mutations", (mutation) => {
    const started = new Set<string>();
    expect(() => beginMarketplaceOperation(runId, mutation, started)).not.toThrow();
    expect(() => beginMarketplaceOperation(runId, mutation, started)).toThrow(/Duplicate/);
  });

  it("does not assume a lost response means absence", () => {
    expect(reconciliation("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "manual-review",
      "The response was lost"))
      .toEqual({
        operationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        status: "manual-review",
        reason: "The response was lost",
      });
  });

  it("separates confirmed applied, confirmed absent and manual reconciliation", () => {
    const operationId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    expect(reconciliation(operationId, "confirmed-applied").status).toBe("confirmed-applied");
    expect(reconciliation(operationId, "confirmed-absent").status).toBe("confirmed-absent");
  });

  it("marks interrupted cleanup incomplete and refuses foreign-run cleanup", () => {
    expect(incompleteCleanup("", [], [])).toEqual({
      blocked: true,
      reason: "A current-run ID is required.",
    });
    expect(incompleteCleanup(runId, [], [{ id: "unknown" }]).blocked).toBe(true);
    const foreign = recordForRun("other-run", "events", "cccccccc-cccc-4ccc-8ccc-cccccccccccc");
    expect(incompleteCleanup(runId, [foreign], []).blocked).toBe(true);
  });

  it("does not let synthetic ledger records authorise real cleanup", () => {
    const synthetic = recordForRun("00000000000000000000000000000000", "events",
      "dddddddd-dddd-4ddd-8ddd-dddddddddddd");
    expect(incompleteCleanup(runId, [synthetic], []).blocked).toBe(true);
    expect(() => cleanupPlan(runId, [synthetic])).toThrow(/provenance/);
    expect(incompleteCleanup(runId, [], [])).toEqual({ blocked: false, reason: "" });
  });
});
