import { isolatedEndpoint } from "./isolatedTestGuard";

type IsolationFixtures = {
  firstId: string | undefined;
  secondId: string | undefined;
  firstToken: string | undefined;
  secondToken: string | undefined;
  unrelatedToken: string | undefined;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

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

async function checkIsolatedReservationIsolation(
  confirmation: string | undefined,
  endpoint: string | undefined,
  fixtures: IsolationFixtures,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const url = isolatedEndpoint(confirmation, endpoint);
  const { firstId, secondId, firstToken, secondToken, unrelatedToken } = fixtures;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!firstId || !secondId || !uuid.test(firstId) || !uuid.test(secondId)) {
    throw new Error("Two valid isolated reservation IDs are required.");
  }
  if (firstId.toLowerCase() === secondId.toLowerCase()) {
    throw new Error("The isolated reservation IDs must be distinct.");
  }
  if (!firstToken?.trim() || !secondToken?.trim() || !unrelatedToken?.trim()) {
    throw new Error("Three isolated test-user tokens are required.");
  }
  if (new Set([firstToken.trim(), secondToken.trim(), unrelatedToken.trim()]).size !== 3) {
    throw new Error("The isolated test-user tokens must be distinct.");
  }

  const body = JSON.stringify({
    query: "query RowIsolation($ids: [uuid!]!) { ticket_reservations(where: {id: {_in: $ids}}) { id attendee_name attendee_email } }",
    variables: { ids: [firstId, secondId] },
  });
  for (const [token, expected] of [[firstToken, firstId], [secondToken, secondId], [unrelatedToken, undefined]] as const) {
    const response = await fetcher(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}`, "x-hasura-role": "user" },
      body, redirect: "error", signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Isolated GraphQL request failed (${response.status}).`);
    let payload: unknown;
    try {
      payload = await response.json();
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      throw new Error("Isolated GraphQL returned invalid JSON.");
    }
    if (!isRecord(payload) || ("errors" in payload && payload.errors !== undefined) ||
      !isRecord(payload.data) || !Array.isArray(payload.data.ticket_reservations)) {
      throw new Error("Isolated reservation row isolation did not match the expected contract.");
    }
    const rows: unknown[] = payload.data.ticket_reservations;
    if (expected === undefined ? rows.length !== 0 :
      rows.length !== 1 || !isRecord(rows[0]) || typeof rows[0].id !== "string" ||
      rows[0].id.toLowerCase() !== expected.toLowerCase() ||
      typeof rows[0].attendee_name !== "string" || typeof rows[0].attendee_email !== "string") {
      throw new Error("Isolated reservation row isolation did not match the expected contract.");
    }
  }
}

export { checkIsolatedPermissions, checkIsolatedReservationIsolation };
