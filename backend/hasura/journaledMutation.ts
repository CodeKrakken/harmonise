import { randomUUID } from "node:crypto";
import { appendLedger, readLedger, unresolvedOperations } from "./disposableLedger";
import type { Entry } from "./disposableLedger";

type CreatedEntry = Extract<Entry, { kind: "record" | "identity" }>;

async function journaledMutation<T>(
  path: string,
  action: string,
  records: string[],
  mutate: () => Promise<T>,
  created: (result: T) => CreatedEntry[] | Promise<CreatedEntry[]>,
): Promise<T> {
  if (unresolvedOperations(readLedger(path).entries).length !== 0) {
    throw new Error("Unresolved ledger operations require reconciliation.");
  }
  const id = randomUUID();
  appendLedger(path, { kind: "operation", id, action, status: "started", records });
  try {
    const result = await mutate();
    for (const entry of await created(result)) appendLedger(path, entry);
    appendLedger(path, { kind: "operation", id, action, status: "succeeded", records });
    return result;
  } catch (error) {
    try {
      appendLedger(path, { kind: "operation", id, action, status: "unknown", records });
    } catch (journalError) {
      throw new AggregateError([error, journalError], "Mutation or ledger outcome could not be recorded.");
    }
    throw error;
  }
}

export { journaledMutation };
