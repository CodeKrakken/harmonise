// @vitest-environment node
import { describe, expect, it } from "vitest";
import { isolatedEndpoint } from "./isolatedTestGuard";

describe("isolated integration test guard", () => {
  it("accepts only explicit opt-in and a loopback GraphQL endpoint", () => {
    expect(isolatedEndpoint("YES_ISOLATED_ONLY", "http://127.0.0.1:8080/v1/graphql"))
      .toBe("http://127.0.0.1:8080/v1/graphql");
    expect(isolatedEndpoint("YES_ISOLATED_ONLY", "http://[::1]:8080/v1/graphql"))
      .toBe("http://[::1]:8080/v1/graphql");
  });

  it("rejects missing confirmation, remote addresses, embedded credentials and redirects", () => {
    for (const [confirmation, endpoint] of [
      ["", "http://127.0.0.1:8080/v1/graphql"],
      ["YES_ISOLATED_ONLY", "https://example.test/v1/graphql"],
      ["YES_ISOLATED_ONLY", "http://localhost:8080/v1/graphql"],
      ["YES_ISOLATED_ONLY", "http://localhost.example.test/v1/graphql"],
      ["YES_ISOLATED_ONLY", "http://name:password@localhost/v1/graphql"],
      ["YES_ISOLATED_ONLY", "http://localhost/v1/graphql?redirect=remote"],
      ["YES_ISOLATED_ONLY", "http://localhost/other"],
    ]) expect(() => isolatedEndpoint(confirmation, endpoint)).toThrow();
  });
});
