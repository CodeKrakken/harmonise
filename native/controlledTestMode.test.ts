import { describe, expect, it } from "vitest";
import { assertControlledTestMode } from "./controlledTestMode.production";

describe("production native backend", () => {
  it("rejects controlled test mode even if it is requested at runtime", () => {
    expect(() => assertControlledTestMode(true, "https://example.test/v1/graphql", "user"))
      .toThrow("Controlled test mode is unavailable in production builds.");
    expect(() => assertControlledTestMode(false, "https://example.com/v1/graphql", "user"))
      .not.toThrow();
  });
});
