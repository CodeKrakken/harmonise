import { isolatedEndpoint } from "./isolatedTestGuard";

async function checkIsolatedPermissions(
  confirmation: string | undefined,
  endpoint: string | undefined,
  token: string | undefined,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const url = isolatedEndpoint(confirmation, endpoint);
  if (!token?.trim()) throw new Error("An isolated test-user token is required.");
  const body = JSON.stringify({ query: "query { ticket_reservations(limit: 1) { id } }" });
  async function request(headers: Record<string, string>): Promise<unknown> {
    const response = await fetcher(url, {
      method: "POST", headers: { "content-type": "application/json", ...headers },
      body, redirect: "error", signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Isolated GraphQL request failed (${response.status}).`);
    return response.json();
  }
  const anonymous: unknown = await request({});
  if (typeof anonymous !== "object" || anonymous === null || !("errors" in anonymous) ||
    !Array.isArray(anonymous.errors) || anonymous.errors.length !== 1) {
    throw new Error("Anonymous reservation reads were not denied as expected.");
  }
  const error: unknown = anonymous.errors[0];
  if (typeof error !== "object" || error === null || !("message" in error) ||
    typeof error.message !== "string" || !error.message.includes("ticket_reservations") ||
    !("extensions" in error) || typeof error.extensions !== "object" || error.extensions === null ||
    !("code" in error.extensions) || error.extensions.code !== "validation-failed") {
    throw new Error("Anonymous denial did not match the expected schema restriction.");
  }
  const authenticated: unknown = await request({
    authorization: `Bearer ${token}`, "x-hasura-role": "user",
  });
  if (typeof authenticated !== "object" || authenticated === null || !("data" in authenticated) ||
    typeof authenticated.data !== "object" || authenticated.data === null ||
    !("ticket_reservations" in authenticated.data) || !Array.isArray(authenticated.data.ticket_reservations) ||
    ("errors" in authenticated && authenticated.errors !== undefined)) {
    throw new Error("Authenticated reservation access did not match the expected contract.");
  }
}

export { checkIsolatedPermissions };
