import { readLedger, unresolvedOperations } from "./disposableLedger";
import type { Entry } from "./disposableLedger";
import { journaledMutation } from "./journaledMutation";
import { reconciliation } from "./marketplaceRun";
import type { MarketplaceMutationType, ReconciliationResult } from "./marketplaceRun";

type CreatedEntry = Extract<Entry, { kind: "record" | "identity" }>;

async function journalMarketplaceMutation<T>(
  ledgerPath: string,
  action: MarketplaceMutationType,
  operationKey: string,
  records: string[],
  mutate: () => Promise<T>,
  created: (result: T) => CreatedEntry[] | Promise<CreatedEntry[]>,
): Promise<T> {
  if (!ledgerPath.trim()) throw new Error("A private run ledger is required.");
  if (!operationKey.trim()) throw new Error("A unique marketplace operation key is required.");
  const ledger = readLedger(ledgerPath);
  if (ledger.entries.some((entry) =>
    entry.kind === "operation" && entry.action === action &&
    entry.records.join("|") === records.join("|"))) {
    throw new Error("Duplicate marketplace operation attempt.");
  }
  return journaledMutation(ledgerPath, action, records, mutate, created);
}

async function reconcileInterruptedMarketplaceRun(
  ledgerPath: string,
  _lookup: (operation: Extract<Entry, { kind: "operation" }>) =>
    Promise<{ state: "present" | "absent" | "unknown"; records?: CreatedEntry[] }>,
): Promise<ReconciliationResult[]> {
  const ledger = readLedger(ledgerPath);
  const results: ReconciliationResult[] = [];
  for (const operationId of unresolvedOperations(ledger.entries)) {
    const operation = ledger.entries.filter((item) =>
      item.kind === "operation" && item.id === operationId).at(-1);
    if (operation?.kind !== "operation") {
      results.push(reconciliation(operationId, "manual-review", "Interrupted operation evidence is incomplete."));
      continue;
    }
    results.push(reconciliation(operation.id, "manual-review",
      "Independent reconciliation evidence is not available."));
  }
  return results;
}

export { journalMarketplaceMutation, reconcileInterruptedMarketplaceRun };
