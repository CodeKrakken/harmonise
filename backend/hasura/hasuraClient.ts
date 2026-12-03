type HasuraClientOptions = {
  endpoint: string;
  getAccessToken: () => Promise<string | null>;
  allowAnonymous?: boolean;
  fetcher?: typeof fetch;
};

type HasuraClient = {
  request: <Data>(
    query: string,
    variables?: Record<string, unknown>,
  ) => Promise<Data>;
};

function isObject(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function createHasuraClient({
  endpoint,
  getAccessToken,
  allowAnonymous = false,
  fetcher = globalThis.fetch,
}: HasuraClientOptions): HasuraClient {
  const url = endpoint.trim();

  if (!url) {
    throw new Error(
      "Hasura GraphQL endpoint is not configured.",
    );
  }

  async function request<Data>(
    query: string,
    variables?: Record<string, unknown>,
  ): Promise<Data> {
    const token = await getAccessToken();

    if (!token && !allowAnonymous) {
      throw new Error("Sign in to access the backend.");
    }

    const headers: Record<string, string> = {
      "content-type": "application/json",
    };

    if (token) {
      headers.authorization = `Bearer ${token}`;
    }

    const response = await fetcher(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ query, variables }),
    });

    if (!response.ok) {
      throw new Error(
        `Hasura request failed (${response.status}).`,
      );
    }

    const payload: unknown = await response.json();

    if (!isObject(payload)) {
      throw new Error(
        "Hasura returned an invalid GraphQL response.",
      );
    }

    if (Array.isArray(payload.errors) && payload.errors.length > 0) {
      const messages = payload.errors.map((error) =>
        isObject(error) && typeof error.message === "string"
          ? error.message
          : undefined,
      );

      if (messages.some((message) => message === undefined)) {
        throw new Error(
          "Hasura returned an invalid GraphQL error response.",
        );
      }

      throw new Error(messages.join("; "));
    }

    if (!("data" in payload) || payload.data === null) {
      throw new Error("Hasura returned no GraphQL data.");
    }

    return payload.data as Data;
  }

  return { request };
}

export { createHasuraClient };
export type { HasuraClient };
