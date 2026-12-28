import { formatFinancialTerms } from "../shared.functions";
import type { LiveEvent } from "../shared.types";

export function formatSlotFee(terms: LiveEvent["slots"][number]["financialTerms"]): string {
  return formatFinancialTerms(terms).replace(/(£\d+)\.00\b/g, "$1");
}
