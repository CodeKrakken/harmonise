type MarketplaceRecordType =
  | "events"
  | "performance_slots"
  | "gig_applications"
  | "confirmed_bookings"
  | "venue_booking_requests";

type MarketplaceMutationType =
  | "publish" | "edit" | "complete" | "cancel" | "apply" | "invite"
  | "respond_invitation" | "decline_applications" | "save_venue_availability"
  | "request_venue" | "respond_venue";

type RunRecord = {
  table: MarketplaceRecordType;
  id: string;
  parents: string[];
  runId: string;
  createdBy: "current-run";
};

type CleanupPlan = { table: MarketplaceRecordType; id: string }[];
type ReconciliationResult =
  | { operationId: string; status: "confirmed-applied" }
  | { operationId: string; status: "confirmed-absent" }
  | { operationId: string; status: "manual-review"; reason: string };

function recordForRun(runId: string, table: MarketplaceRecordType, id: string, parents: string[] = []): RunRecord {
  if (!runId.trim()) throw new Error("A current-run ID is required.");
  if (!id.trim()) throw new Error("A created record ID is required.");
  return { table, id, parents, runId, createdBy: "current-run" };
}

function cleanupPlan(runId: string, records: readonly RunRecord[], unresolved: readonly unknown[] = []): CleanupPlan {
  if (unresolved.length > 0) throw new Error("Interrupted runs require reconciliation; cleanup was not started.");
  if (!runId.trim()) throw new Error("A current-run ID is required.");
  if (records.length > 0) {
    throw new Error("Cleanup refused: verified persisted provenance is required.");
  }
  return [];
}

function assertSafeMarketplaceAction(action: "profile_update" | "account_delete" | "marketplace_mutation"): void {
  if (action !== "marketplace_mutation") {
    throw new Error(`Unsafe operation unavailable: ${action}.`);
  }
}

function beginMarketplaceOperation(runId: string, operationKey: string, started: Set<string>): void {
  if (!runId.trim()) throw new Error("A current-run ID is required.");
  if (!operationKey.trim()) throw new Error("A mutation operation key is required.");
  if (started.has(`${runId}:${operationKey}`)) {
    throw new Error("Duplicate marketplace operation attempt.");
  }
  started.add(`${runId}:${operationKey}`);
}

function reconciliation(
  operationId: string,
  outcome: "confirmed-applied" | "confirmed-absent" | "manual-review",
  reason?: string,
): ReconciliationResult {
  if (!operationId.trim()) throw new Error("An operation ID is required.");
  if (outcome === "manual-review") {
    return { operationId, status: "manual-review", reason: reason || "Read-only reconciliation was inconclusive." };
  }
  return { operationId, status: outcome };
}

function incompleteCleanup(runId: string, records: readonly RunRecord[], unresolved: readonly unknown[]): {
  blocked: boolean;
  reason: string;
} {
  if (!runId.trim()) return { blocked: true, reason: "A current-run ID is required." };
  if (unresolved.length > 0) {
    return { blocked: true, reason: "Interrupted operations require reconciliation before cleanup." };
  }
  if (records.length > 0) {
    return { blocked: true, reason: "Cleanup requires verified persisted provenance." };
  }
  return { blocked: false, reason: "" };
}

export { assertSafeMarketplaceAction, cleanupPlan, recordForRun };
export { beginMarketplaceOperation, incompleteCleanup, reconciliation };
export type { CleanupPlan, MarketplaceMutationType, MarketplaceRecordType, ReconciliationResult, RunRecord };
