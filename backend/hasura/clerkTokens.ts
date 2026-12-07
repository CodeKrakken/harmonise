const CLAIMS_KEY = "https://hasura.io/jwt/claims";
const API = "https://api.clerk.com/v1";

type TokenIdentity = { userId: string; token: string };

function hasExpectedClaims(token: string, userId: string): boolean {
  try {
    const payload: unknown = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"));
    const claims = typeof payload === "object" && payload !== null
      ? (payload as Record<string, unknown>)[CLAIMS_KEY]
      : undefined;
    if (typeof claims !== "object" || claims === null) return false;
    const record = claims as Record<string, unknown>;
    const roles = record["x-hasura-allowed-roles"];
    return record["x-hasura-user-id"] === userId && record["x-hasura-default-role"] === "user" &&
      Array.isArray(roles) && roles.length === 1 && roles[0] === "user";
  } catch {
    return false;
  }
}

function createClerkTokenSource(secretKey: string, fetcher: typeof fetch = fetch) {
  async function clerk(path: string, method = "GET", body?: unknown): Promise<unknown> {
    const response = await fetcher(`${API}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${secretKey}`,
        "content-type": "application/json",
        "user-agent": "harmonise-live-tests",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`Clerk request failed (${response.status}).`);
    return response.json();
  }

  return {
    async mint(email: string): Promise<TokenIdentity> {
      const users = await clerk(`/users?email_address=${encodeURIComponent(email)}`);
      if (!Array.isArray(users) || users.length !== 1) {
        throw new Error("Clerk must return exactly one user for each test email.");
      }
      const userId = String((users[0] as { id: unknown }).id);
      const session = String(((await clerk("/sessions", "POST", { user_id: userId })) as { id: unknown }).id);
      try {
        const { jwt } = (await clerk(`/sessions/${session}/tokens/hasura`, "POST", {})) as { jwt: unknown };
        if (typeof jwt !== "string" || !hasExpectedClaims(jwt, userId)) {
          throw new Error("Clerk token did not contain the claims Hasura expects.");
        }
        return { userId, token: jwt };
      } finally {
        await clerk(`/sessions/${session}/revoke`, "POST", {});
      }
    },
  };
}

export { createClerkTokenSource };
export type { TokenIdentity };
