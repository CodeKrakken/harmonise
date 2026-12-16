// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createClerkTokenSource } from "./clerkTokens";

const claimsKey = "https://hasura.io/jwt/claims";

function jwt(userId: string, claims: Record<string, unknown> = {}): string {
  const payload = {
    [claimsKey]: {
      "x-hasura-user-id": userId,
      "x-hasura-default-role": "user",
      "x-hasura-allowed-roles": ["user"],
      ...claims,
    },
  };
  return `h.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.s`;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function fakeClerk(options: { users?: unknown[]; token?: string; tokenStatus?: number } = {}) {
  const calls: { url: string; method: string; auth: string | null }[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET", auth: new Headers(init?.headers).get("authorization") });
    if (url.includes("/v1/users?")) return json(options.users ?? [{ id: "user_1" }]);
    if (url.endsWith("/v1/sessions")) return json({ id: "sess_1" });
    if (url.endsWith("/tokens/hasura")) {
      return json({ jwt: options.token ?? jwt("user_1") }, options.tokenStatus ?? 200);
    }
    return json({});
  };
  return { calls, fetcher };
}

describe("Clerk Development token source", () => {
  it("keeps an active session available and revokes it only on the caller-controlled lifecycle", async () => {
    const { calls, fetcher } = fakeClerk();
    const source = createClerkTokenSource("sk_test_secret", fetcher);

    const active = await source.mintActive("Band@Example.test");

    expect(active.userId).toBe("user_1");
    expect(calls.some((call) => call.url.endsWith("/revoke"))).toBe(false);
    await active.revoke();
    expect(calls.filter((call) => call.url.endsWith("/revoke"))).toHaveLength(1);
    await active.revoke();
    expect(calls.filter((call) => call.url.endsWith("/revoke"))).toHaveLength(1);
  });

  it("revokes a successfully created session when token creation fails", async () => {
    const { calls, fetcher } = fakeClerk({ tokenStatus: 500 });
    const source = createClerkTokenSource("sk_test_secret", fetcher);

    await expect(source.mintActive("Band@Example.test")).rejects.toThrow(
      "Clerk request failed (500)",
    );
    expect(calls.filter((call) => call.url.endsWith("/revoke"))).toHaveLength(1);
  });

  it("fails closed if a new session does not have an ID", async () => {
    const fetcher: typeof fetch = async (input) => String(input).includes("/v1/users?")
      ? json([{ id: "user_1" }])
      : json({ id: null });
    await expect(createClerkTokenSource("sk_test_secret", fetcher).mintActive("x@example.test"))
      .rejects.toThrow("Clerk returned no session ID.");
  });

  it("reports failed session revocation after token creation fails", async () => {
    const fetcher: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/v1/users?")) return json([{ id: "user_1" }]);
      if (url.endsWith("/v1/sessions")) return json({ id: "sess_1" });
      return json({}, 500);
    };
    await expect(createClerkTokenSource("sk_test_secret", fetcher).mintActive("x@example.test"))
      .rejects.toThrow("Clerk fixture session could not be revoked after a token failure.");
  });

  it("rejects non-object token responses and tokens missing their payload", async () => {
    const base = fakeClerk();
    const fetcher: typeof fetch = async (input, init) => String(input).endsWith("/tokens/hasura")
      ? json(null)
      : base.fetcher(input, init);
    await expect(createClerkTokenSource("sk_test_secret", fetcher).mint("x@example.test"))
      .rejects.toThrow(/claims/);
    await expect(createClerkTokenSource("sk_test_secret", fakeClerk({ token: "header" }).fetcher)
      .mint("x@example.test")).rejects.toThrow(/claims/);
  });

  it("mints a fresh Hasura-template token from a short-lived session and revokes it", async () => {
    const { calls, fetcher } = fakeClerk();
    const source = createClerkTokenSource("sk_test_secret", fetcher);

    const identity = await source.mint("Band@Example.test");

    expect(identity.userId).toBe("user_1");
    expect(identity.token).toBe(jwt("user_1"));
    expect(calls.map((call) => `${call.method} ${new URL(call.url).pathname}`)).toEqual([
      "GET /v1/users", "POST /v1/sessions", "POST /v1/sessions/sess_1/tokens/hasura",
      "POST /v1/sessions/sess_1/revoke",
    ]);
    expect(new URL(calls[0].url).searchParams.get("email_address")).toBe("Band@Example.test");
    expect(calls.every((call) => call.auth === "Bearer sk_test_secret")).toBe(true);
  });

  it("refuses unknown or ambiguous users", async () => {
    for (const users of [[], [{ id: "a" }, { id: "b" }]]) {
      const source = createClerkTokenSource("sk_test_secret", fakeClerk({ users }).fetcher);
      await expect(source.mint("x@example.test")).rejects.toThrow("exactly one");
    }
  });

  it("refuses tokens without the claims Hasura expects, without leaking them", async () => {
    for (const token of [
      jwt("other_user"),
      jwt("user_1", { "x-hasura-default-role": "admin" }),
      jwt("user_1", { "x-hasura-allowed-roles": ["user", "admin"] }),
      "not-a-jwt",
      `h.${Buffer.from("null").toString("base64url")}.s`,
      `h.${Buffer.from(JSON.stringify({ [claimsKey]: "x" })).toString("base64url")}.s`,
      `h.${Buffer.from("{}").toString("base64url")}.s`,
    ]) {
      const source = createClerkTokenSource("sk_test_secret", fakeClerk({ token }).fetcher);
      const error = await source.mint("x@example.test").catch((caught: unknown) => String(caught));
      expect(error).toMatch(/claims|token/i);
      expect(error).not.toContain(token);
    }
  });

  it("reports Clerk failures without including response bodies", async () => {
    const source = createClerkTokenSource("sk_test_secret", fakeClerk({ tokenStatus: 500 }).fetcher);
    await expect(source.mint("x@example.test")).rejects.toThrow("Clerk request failed (500)");
  });
});
