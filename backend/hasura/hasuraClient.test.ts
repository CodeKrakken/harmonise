import { describe, expect, it, vi } from "vitest";

import { createHasuraClient } from "./hasuraClient";

const query = "query Profiles { profiles { id } }";

function response(
  body: unknown,
  status = 200,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("createHasuraClient", () => {
  it("sends authenticated GraphQL requests and returns data", async () => {
    const fetcher = vi.fn(
      async (
        _input: RequestInfo | URL,
        _init?: RequestInit,
      ) => response({ data: { profiles: [{ id: "profile-1" }] } }),
    );
    const client = createHasuraClient({
      endpoint: "https://example.test/v1/graphql",
      getAccessToken: async () => "session-token",
      fetcher,
    });

    await expect(
      client.request<{ profiles: Array<{ id: string }> }>(
        query,
        { userId: "user-1" },
      ),
    ).resolves.toEqual({
      profiles: [{ id: "profile-1" }],
    });

    expect(fetcher).toHaveBeenCalledOnce();
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe("https://example.test/v1/graphql");
    expect(new Headers(init?.headers).get("authorization"))
      .toBe("Bearer session-token");
    expect(JSON.parse(String(init?.body))).toEqual({
      query,
      variables: { userId: "user-1" },
    });
  });

  it("does not issue a request without an access token", async () => {
    const fetcher = vi.fn(
      async (
        _input: RequestInfo | URL,
        _init?: RequestInit,
      ) => response({ data: {} }),
    );
    const client = createHasuraClient({
      endpoint: "https://example.test/v1/graphql",
      getAccessToken: async () => null,
      fetcher,
    });

    await expect(client.request(query))
      .rejects.toThrow("Sign in to access the backend.");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("allows anonymous requests without adding an authorization header", async () => {
    const fetcher = vi.fn(
      async (
        _input: RequestInfo | URL,
        _init?: RequestInit,
      ) => response({ data: { profiles: [] } }),
    );
    const client = createHasuraClient({
      endpoint: "https://example.test/v1/graphql",
      getAccessToken: async () => null,
      allowAnonymous: true,
      fetcher,
    });

    await expect(client.request(query)).resolves.toEqual({
      profiles: [],
    });

    const [, init] = fetcher.mock.calls[0];
    const headers = new Headers(init?.headers);
    expect(headers.has("authorization")).toBe(false);
    expect(headers.has("x-hasura-role")).toBe(false);
  });

  it("reports HTTP failures", async () => {
    const client = createHasuraClient({
      endpoint: "https://example.test/v1/graphql",
      getAccessToken: async () => "session-token",
      fetcher: async () => response({}, 503),
    });

    await expect(client.request(query))
      .rejects.toThrow("Hasura request failed (503).");
  });

  it("surfaces GraphQL errors", async () => {
    const client = createHasuraClient({
      endpoint: "https://example.test/v1/graphql",
      getAccessToken: async () => "session-token",
      fetcher: async () => response({
        errors: [{ message: "Permission denied." }],
      }),
    });

    await expect(client.request(query))
      .rejects.toThrow("Permission denied.");
  });

  it("reports invalid GraphQL error payloads", async () => {
    const client = createHasuraClient({
      endpoint: "https://example.test/v1/graphql",
      getAccessToken: async () => "session-token",
      fetcher: async () => response({ errors: [{}] }),
    });

    await expect(client.request(query))
      .rejects.toThrow(
        "Hasura returned an invalid GraphQL error response.",
      );
  });

  it("rejects malformed GraphQL responses", async () => {
    const client = createHasuraClient({
      endpoint: "https://example.test/v1/graphql",
      getAccessToken: async () => "session-token",
      fetcher: async () => response({}),
    });

    await expect(client.request(query))
      .rejects.toThrow("Hasura returned no GraphQL data.");
  });

  it("rejects non-object GraphQL responses", async () => {
    const client = createHasuraClient({
      endpoint: "https://example.test/v1/graphql",
      getAccessToken: async () => "session-token",
      fetcher: async () => response(null),
    });

    await expect(client.request(query))
      .rejects.toThrow(
        "Hasura returned an invalid GraphQL response.",
      );
  });

  it("requires a configured endpoint", () => {
    expect(() => createHasuraClient({
      endpoint: " ",
      getAccessToken: async () => "session-token",
    })).toThrow("Hasura GraphQL endpoint is not configured.");
  });
});
