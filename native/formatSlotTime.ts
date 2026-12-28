import type { PerformanceSlot } from "../shared.types";

type SlotTime = Pick<PerformanceSlot, "startTime" | "durationMinutes">;

export function formatSlotEndTime({ startTime, durationMinutes }: SlotTime): string {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(startTime) ||
      !Number.isSafeInteger(durationMinutes) || durationMinutes <= 0) {
    return "End time unavailable";
  }
  const [hours, minutes] = startTime.split(":").map(Number);
  const end = (hours * 60 + minutes + durationMinutes % 1440) % 1440;
  return `${String(Math.floor(end / 60)).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}`;
}

export function formatSlotTime(slot: SlotTime): string {
  return `${slot.startTime} - ${formatSlotEndTime(slot)}`;
}
