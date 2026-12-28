import { describe, expect, it } from "vitest";

import { formatSlotEndTime, formatSlotTime } from "./formatSlotTime";

describe("slot end times", () => {
  it.each([
    ["20:00", 5, "20:05"],
    ["20:00", 25, "20:25"],
    ["19:30", 45, "20:15"],
    ["23:50", 20, "00:10"],
    ["23:30", 1500, "00:30"],
  ])("calculates %s plus %i minutes as %s", (startTime, durationMinutes, expected) => {
    const slot = { startTime, durationMinutes };
    expect(formatSlotEndTime(slot)).toBe(expected);
    expect(formatSlotTime(slot)).toBe(`${startTime} - ${expected}`);
  });

  it.each([
    ["25:00", 10],
    ["20:00", 0],
    ["20:00", 1.5],
  ])("reports an unavailable end time for invalid slot data", (startTime, durationMinutes) => {
    expect(formatSlotEndTime({ startTime, durationMinutes })).toBe("End time unavailable");
  });
});
