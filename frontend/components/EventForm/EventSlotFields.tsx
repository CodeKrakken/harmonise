import { useState } from "react";
import type { FinancialTerms, PerformanceSlot } from "../../../shared.types";

type Arrangement = FinancialTerms["type"];

function field(data: FormData, slotId: number, name: string): string {
  return String(data.get(`slot-${slotId}-${name}`) ?? "");
}

export function readSlot(data: FormData, slotId: number): PerformanceSlot {
  const value = (name: string) => field(data, slotId, name);
  const pence = (name: string) => Math.round(Number(value(name)) * 100);
  let financialTerms: FinancialTerms;
  switch (value("arrangement")) {
    case "percentage_ticket_revenue":
      financialTerms = { type: "percentage_ticket_revenue", percentage: Number(value("percentage")) };
      break;
    case "door_split":
      financialTerms = { type: "door_split", bandPercentage: Number(value("bandPercentage")) };
      break;
    case "guaranteed_minimum_plus_percentage":
      financialTerms = { type: "guaranteed_minimum_plus_percentage", minimumPence: pence("minimum"), percentage: Number(value("percentage")) };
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
    id: crypto.randomUUID(), title: value("title").trim(), genre: value("genre").trim(),
    startTime: value("startTime"), durationMinutes: Number(value("duration")),
    financialTerms, status: "available",
  };
}

export function EventSlotFields({ slotId, number, removable, onRemove }: {
  slotId: number; number: number; removable: boolean; onRemove: () => void;
}) {
  const [arrangement, setArrangement] = useState<Arrangement>("fixed_fee");
  const name = (fieldName: string) => `slot-${slotId}-${fieldName}`;
  return <fieldset>
    <legend>Performance slot {number}</legend>
    <label>Slot title<input name={name("title")} required /></label>
    <label>Genre<input name={name("genre")} required /></label>
    <label>Slot start time<input name={name("startTime")} type="time" required /></label>
    <label>Slot duration (minutes)<input name={name("duration")} type="number" min="1" step="1" required /></label>
    <label>Financial arrangement
      <select name={name("arrangement")} value={arrangement}
        onChange={(event) => setArrangement(event.target.value as Arrangement)}>
        <option value="fixed_fee">Fixed fee</option>
        <option value="percentage_ticket_revenue">Percentage of ticket revenue</option>
        <option value="door_split">Door split</option>
        <option value="guaranteed_minimum_plus_percentage">Guarantee plus percentage</option>
        <option value="no_guarantee">No guarantee</option>
      </select>
    </label>
    {arrangement === "fixed_fee" && <label>Fixed fee (£)<input name={name("fee")} type="number" min="0" step="0.01" required /></label>}
    {(arrangement === "percentage_ticket_revenue" || arrangement === "guaranteed_minimum_plus_percentage") &&
      <>
        {arrangement === "guaranteed_minimum_plus_percentage" &&
          <label>Guaranteed minimum (£)<input name={name("minimum")} type="number" min="0" step="0.01" required /></label>}
        <label>Revenue percentage (%)<input name={name("percentage")} type="number" min="0" max="100" step="0.1" required /></label>
      </>}
    {arrangement === "door_split" && <label>Band door percentage (%)<input name={name("bandPercentage")} type="number" min="0" max="100" step="0.1" required /></label>}
    {arrangement === "no_guarantee" && <p>No minimum payment is guaranteed.</p>}
    {removable && <button type="button" onClick={onRemove}>Remove performance slot {number}</button>}
  </fieldset>;
}
