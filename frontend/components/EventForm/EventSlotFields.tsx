import { useState } from "react";
import type { FinancialTerms, PerformanceSlot } from "../../../shared.types";

type Arrangement = FinancialTerms["type"];

function field(data: FormData, slotId: number, name: string): string {
  return String(data.get(`slot-${slotId}-${name}`) ?? "");
}

export function readSlot(
  data: FormData,
  slotId: number,
  existing?: PerformanceSlot,
  shared = false,
): PerformanceSlot {
  const value = (name: string) => field(data, slotId, name);
  const pence = (name: string) => Math.round(Number(value(name)) * 100);
  const basis = value("basis");
  if (shared && (value("arrangement") === "percentage_ticket_revenue" ||
    value("arrangement") === "guaranteed_minimum_plus_percentage") && basis !== "gross" && basis !== "net") {
    throw new Error("Choose gross or net.");
  }
  const percentageBasis: { basis?: "gross" | "net" } =
    shared && (basis === "gross" || basis === "net") ? { basis } : {};
  let financialTerms: FinancialTerms;
  switch (value("arrangement")) {
    case "percentage_ticket_revenue":
      financialTerms = { type: "percentage_ticket_revenue", percentage: Number(value("percentage")), ...percentageBasis };
      break;
    case "door_split":
      if (shared && basis !== "gross" && basis !== "net" && (basis !== "" ||
        existing?.financialTerms.type !== "door_split" || existing.financialTerms.basis ||
        existing.financialTerms.bandPercentage !== Number(value("bandPercentage")))) {
        throw new Error("Choose gross or net.");
      }
      financialTerms = { type: "door_split", bandPercentage: Number(value("bandPercentage")), ...percentageBasis };
      break;
    case "guaranteed_minimum_plus_percentage":
      financialTerms = { type: "guaranteed_minimum_plus_percentage", minimumPence: pence("minimum"), percentage: Number(value("percentage")), ...percentageBasis };
      break;
    case "no_guarantee":
      financialTerms = { type: "no_guarantee" };
      break;
    case "fixed_fee":
      financialTerms = { type: "fixed_fee", amountPence: pence("fee") };
      break;
    default:
      throw new Error("Choose a valid financial arrangement.");
  }
  return {
    id: existing?.id ?? crypto.randomUUID(),
    startTime: value("startTime"), durationMinutes: Number(value("duration")),
    financialTerms, status: existing?.status ?? "available",
  };
}

export function EventSlotFields({
  slotId,
  number,
  removable,
  initialSlot,
  shared = false,
  onRemove,
}: {
  slotId: number;
  number: number;
  removable: boolean;
  initialSlot?: PerformanceSlot;
  shared?: boolean;
  onRemove: () => void;
}) {
  const [arrangement, setArrangement] = useState<Arrangement>(
    initialSlot?.financialTerms.type ?? "fixed_fee",
  );
  const name = (fieldName: string) => `slot-${slotId}-${fieldName}`;
  const terms = initialSlot?.financialTerms;
  return <fieldset>
    <legend>Performance slot {number}</legend>
    <label>Slot start time<input name={name("startTime")} type="time" defaultValue={initialSlot?.startTime} required /></label>
    <label>Slot duration (minutes)<input name={name("duration")} type="number" min="1" step="1" defaultValue={initialSlot?.durationMinutes} required /></label>
    <label>Financial arrangement
      <select name={name("arrangement")} value={arrangement}
        onChange={(event) => setArrangement(event.target.value as Arrangement)}>
        <option value="fixed_fee">Fixed fee</option>
        <option value="percentage_ticket_revenue">Percentage of ticket revenue</option>
        {(!shared || terms?.type === "door_split") && <option value="door_split">Door split</option>}
        <option value="guaranteed_minimum_plus_percentage">Guarantee plus percentage</option>
        {(!shared || terms?.type === "no_guarantee") && <option value="no_guarantee">No guarantee</option>}
      </select>
    </label>
    {arrangement === "fixed_fee" && <label>Fixed fee (£)<input name={name("fee")} type="number" min="0" step="0.01" defaultValue={terms?.type === "fixed_fee" ? (terms.amountPence / 100).toFixed(2) : undefined} required /></label>}
    {(arrangement === "percentage_ticket_revenue" || arrangement === "guaranteed_minimum_plus_percentage") &&
      <>
        {arrangement === "guaranteed_minimum_plus_percentage" &&
          <label>Guaranteed minimum (£)<input name={name("minimum")} type="number" min="0" step="0.01" defaultValue={terms?.type === "guaranteed_minimum_plus_percentage" ? (terms.minimumPence / 100).toFixed(2) : undefined} required /></label>}
        <label>Revenue percentage (%)<input name={name("percentage")} type="number" min="0" max="100" step="0.1" defaultValue={terms?.type === "percentage_ticket_revenue" || terms?.type === "guaranteed_minimum_plus_percentage" ? terms.percentage : undefined} required /></label>
        {shared && <label>Percentage basis<select name={name("basis")} defaultValue={terms?.type === "percentage_ticket_revenue" || terms?.type === "guaranteed_minimum_plus_percentage" ? terms.basis ?? "" : ""} required><option value="">Choose gross or net</option><option value="gross">Gross</option><option value="net">Net</option></select></label>}
      </>}
    {arrangement === "door_split" && <>
      <label>Band door percentage (%)<input name={name("bandPercentage")} type="number" min="0" max="100" step="0.1" defaultValue={terms?.type === "door_split" ? terms.bandPercentage : undefined} required /></label>
      {shared && <label>Percentage basis<select name={name("basis")} defaultValue={terms?.type === "door_split" ? terms.basis ?? "" : ""}>
        <option value="">Not specified</option><option value="gross">Gross</option><option value="net">Net</option>
      </select></label>}
    </>}
    {arrangement === "no_guarantee" && <p>No minimum payment is guaranteed.</p>}
    {removable && <button type="button" onClick={onRemove}>Remove performance slot {number}</button>}
  </fieldset>;
}
