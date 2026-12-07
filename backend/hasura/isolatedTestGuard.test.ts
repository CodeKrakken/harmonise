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

  it("accepts only the pinned remote test project over HTTPS", () => {
    expect(isolatedEndpoint("YES_ISOLATED_ONLY", "https://harmonise-test.hasura.app/v1/graphql"))
      .toBe("https://harmonise-test.hasura.app/v1/graphql");
    for (const endpoint of [
      "http://harmonise-test.hasura.app/v1/graphql",
      "https://dominant-tahr-12.hasura.app/v1/graphql",
      "https://harmonise-test.hasura.app.example.test/v1/graphql",
      "https://other.hasura.app/v1/graphql",
      "https://harmonise-test.hasura.app/v1/graphql?x=1",
      "https://harmonise-test.hasura.app:8443/v1/graphql",
    ]) expect(() => isolatedEndpoint("YES_ISOLATED_ONLY", endpoint)).toThrow();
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
