// @vitest-environment node
import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { AccountType } from "../../shared.types";
import { EXISTING_TEST_IDENTITY } from "./disposableLedger";
import { createMarketplaceTokenProvider, requireVerifiedMarketplaceProvenance, verifiedMarketplaceSessions } from "./marketplaceSessions";

const roles: AccountType[] = ["band", "promoter", "venue"];
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "testkey", alg: "RS256", use: "sig" };
const emails = { band: "band@example.test", promoter: "promoter@example.test", venue: "venue@example.test" };
const now = Math.floor(Date.now() / 1000);
const issuer = `https://${EXISTING_TEST_IDENTITY.clerk.domain}`;

function token(role: AccountType, changes: Record<string, unknown> = {}, headerChanges: Record<string, unknown> = {}) {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", kid: "testkey", typ: "JWT", ...headerChanges })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({
    iss: issuer, sub: EXISTING_TEST_IDENTITY.accounts[role], sid: `sess_${role}`,
    iat: now - 1, nbf: now - 1, exp: now + 120, ...changes,
  })).toString("base64url");
  const data = `${header}.${payload}`;
  return `${data}.${sign("RSA-SHA256", Buffer.from(data), privateKey).toString("base64url")}`;
}

function setup(options: { keys?: unknown; instance?: unknown; accountRole?: AccountType; session?: Record<string, unknown> } = {}) {
  const tokens = { band: token("band"), promoter: token("promoter"), venue: token("venue") };
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    expect(init?.method).toBe("GET");
    expect(init?.redirect).toBe("error");
    const path = new URL(String(url)).pathname;
    if (path === "/.well-known/jwks.json") return Response.json({ keys: options.keys ?? [jwk] });
    if (path === "/v1/instance") return Response.json(options.instance ?? {
      object: "instance", id: "ins_approved", environment_type: "development",
    });
    if (path === "/v1/users") {
      const email = new URL(String(url)).searchParams.get("email_address");
      const role = roles.find((item) => emails[item] === email)!;
      return Response.json([{
        object: "user", id: EXISTING_TEST_IDENTITY.accounts[options.accountRole ?? role],
        primary_email_address_id: "idn_primary",
        email_addresses: [{ object: "email_address", id: "idn_primary", email_address: email }],
      }]);
    }
    const role = roles.find((item) => path === `/v1/sessions/sess_${item}`);
    if (!role) throw new Error("Unexpected request");
    return Response.json({
      object: "session", id: `sess_${role}`, user_id: EXISTING_TEST_IDENTITY.accounts[role],
      status: "active", actor: null, expire_at: (now + 600) * 1000,
      abandon_at: (now + 600) * 1000, ...options.session,
    });
  });
  return { input: { tokens, sessionIds: { band: "sess_band", promoter: "sess_promoter", venue: "sess_venue" },
    emails, secretKey: "sk_test_fake", instanceId: "ins_approved" }, fetcher };
}

function sessionConfig(input: ReturnType<typeof setup>["input"]) {
  const { sessionIds, emails, secretKey, instanceId } = input;
  return { sessionIds, emails, secretKey, instanceId };
}

describe("controlled marketplace sessions", () => {
  it("verifies signatures, exact accounts and existing active Clerk sessions with GETs only", async () => {
    const { input, fetcher } = setup();
    const result = await verifiedMarketplaceSessions(input, fetcher);
    for (const role of roles) {
      expect(result[role]).toMatchObject({
        userId: EXISTING_TEST_IDENTITY.accounts[role], sessionId: `sess_${role}`, token: input.tokens[role],
      });
    }
    expect(fetcher).toHaveBeenCalledTimes(8);
  });

  it("accepts Clerk's signed session-token header fields", async () => {
    const { input, fetcher } = setup();
    input.tokens.band = token("band", {}, { cat: "session", oiat: now - 1 });
    await expect(verifiedMarketplaceSessions(input, fetcher)).resolves.toMatchObject({
      band: { userId: EXISTING_TEST_IDENTITY.accounts.band, sessionId: "sess_band" },
    });
  });

  it("rejects forged, expired, wrong-issuer, wrong-account and ambiguous-key tokens", async () => {
    const authentic = token("band").split(".");
    const tampered = `${authentic[0]}.${Buffer.from(JSON.stringify({
      iss: issuer, sub: EXISTING_TEST_IDENTITY.accounts.band, sid: "sess_other", iat: now - 1, exp: now + 120,
    })).toString("base64url")}.${authentic[2]}`;
    for (const bad of [
      tampered,
      token("band").replace(/.$/, (c) => c === "A" ? "B" : "A"),
      token("band", { exp: now - 1 }),
      token("band", { nbf: now + 60 }),
      token("band", { iss: "https://other.example" }),
      token("band", { sub: EXISTING_TEST_IDENTITY.accounts.venue }),
      token("band", { sid: "../sessions" }),
      token("band", {}, { alg: "none" }),
      token("band", {}, { jku: "https://other.example" }),
      token("band", {}, { crit: ["cat"], cat: "session" }),
      token("band", {}, { cat: {} }),
      token("band", {}, { oiat: "invalid" }),
      "not.a.jwt",
    ]) {
      const { input, fetcher } = setup();
      input.tokens.band = bad;
      await expect(verifiedMarketplaceSessions(input, fetcher)).rejects.toThrow();
      expect(fetcher.mock.calls.every(([url]) => String(url).endsWith("/.well-known/jwks.json"))).toBe(true);
    }
    const duplicate = setup({ keys: [jwk, jwk] });
    await expect(verifiedMarketplaceSessions(duplicate.input, duplicate.fetcher)).rejects.toThrow();
    const duplicateSession = setup();
    duplicateSession.input.tokens.venue = token("venue", { sid: "sess_band" });
    await expect(verifiedMarketplaceSessions(duplicateSession.input, duplicateSession.fetcher))
      .rejects.toThrow(/distinct/);
  });

  it("rejects wrong instance, wrong account, inactive session, and tokens outliving sessions", async () => {
    for (const options of [
      { instance: { object: "instance", id: "ins_other", environment_type: "development" } },
      { instance: { object: "instance", id: "ins_approved", environment_type: "production" } },
      { accountRole: "venue" as const },
      { session: { status: "revoked" } },
      { session: { actor: { sub: "user_other" } } },
      { session: { expire_at: (now + 60) * 1000 } },
    ]) {
      const { input, fetcher } = setup(options);
      await expect(verifiedMarketplaceSessions(input, fetcher)).rejects.toThrow();
    }
  });

  it("keeps an independent provenance and cleanup blocker", () => {
    expect(() => requireVerifiedMarketplaceProvenance()).toThrow(/provenance.*cleanup.*not integrated/);
  });

  it("does not disclose token or transport details on failure", async () => {
    const { input } = setup();
    const fetcher: typeof fetch = async () => { throw new Error(input.tokens.band); };
    const error = await verifiedMarketplaceSessions(input, fetcher).catch((caught: unknown) => String(caught));
    expect(error).toContain("Could not verify session signing keys");
    expect(error).not.toContain(input.tokens.band);
  });

  it("rejects missing, malformed or duplicate session IDs before any request", async () => {
    for (const sessionIds of [
      { band: "", promoter: "sess_promoter", venue: "sess_venue" },
      { band: "../sessions", promoter: "sess_promoter", venue: "sess_venue" },
      { band: "sess_venue", promoter: "sess_promoter", venue: "sess_venue" },
    ]) {
      const { input, fetcher } = setup();
      await expect(createMarketplaceTokenProvider({ ...sessionConfig(input), sessionIds }, async () => {}, fetcher)).rejects.toThrow();
      expect(fetcher).not.toHaveBeenCalled();
    }
  });

  it.each(["wrong-instance", "production", "wrong-account", "missing-session", "wrong-session",
    "wrong-owner", "inactive", "impersonated", "expired"])(
    "does not POST when preflight rejects %s", async (failure) => {
      const { input, fetcher: reads } = setup();
      const fetcher = vi.fn<typeof fetch>(async (url, init) => {
        expect(init?.method).toBe("GET");
        const path = new URL(String(url)).pathname;
        if (path === "/v1/instance" && (failure === "wrong-instance" || failure === "production")) {
          return Response.json({ object: "instance", id: failure === "wrong-instance" ? "ins_other" : "ins_approved",
            environment_type: failure === "production" ? "production" : "development" });
        }
        if (path === "/v1/users" && failure === "wrong-account" &&
            new URL(String(url)).searchParams.get("email_address") === emails.venue) {
          return Response.json([{
            object: "user", id: EXISTING_TEST_IDENTITY.accounts.band, primary_email_address_id: "idn_primary",
            email_addresses: [{ object: "email_address", id: "idn_primary", email_address: emails.venue }],
          }]);
        }
        if (path === "/v1/sessions/sess_venue") {
          if (failure === "missing-session") return new Response("", { status: 404 });
          const session = {
            object: "session", id: failure === "wrong-session" ? "sess_other" : "sess_venue",
            user_id: failure === "wrong-owner" ? EXISTING_TEST_IDENTITY.accounts.band : EXISTING_TEST_IDENTITY.accounts.venue,
            status: failure === "inactive" ? "revoked" : "active",
            actor: failure === "impersonated" ? { sub: "user_other" } : null,
            expire_at: (failure === "expired" ? now - 1 : now + 600) * 1000,
            abandon_at: (now + 600) * 1000,
          };
          return Response.json(session);
        }
        return reads(url, init);
      });
      const enrollment = vi.fn();
      await expect(createMarketplaceTokenProvider(sessionConfig(input), enrollment, fetcher)).rejects.toThrow();
      expect(fetcher.mock.calls.every(([, init]) => init?.method === "GET")).toBe(true);
      expect(enrollment).not.toHaveBeenCalled();
    },
  );

  it.each(["wrong-session", "wrong-account", "forged", "enrollment"])(
    "does not release an initially acquired token on %s", async (failure) => {
      const { input, fetcher: reads } = setup();
      const fetcher = vi.fn<typeof fetch>(async (url, init) => {
        if (init?.method !== "POST") return reads(url, init);
        const role = roles.find((item) => String(url).endsWith(`/sessions/sess_${item}/tokens`))!;
        const changes: Record<string, unknown> = {};
        if (role === "band" && failure === "wrong-session") changes.sid = "sess_other";
        if (role === "band" && failure === "wrong-account") changes.sub = EXISTING_TEST_IDENTITY.accounts.venue;
        let jwt = token(role, changes);
        if (role === "band" && failure === "forged") jwt = `${jwt.slice(0, -1)}${jwt.endsWith("A") ? "B" : "A"}`;
        return Response.json({ object: "token", jwt });
      });
      const enrollment = vi.fn(async () => { if (failure === "enrollment") throw new Error("sensitive"); });
      const error = await createMarketplaceTokenProvider(sessionConfig(input), enrollment, fetcher).catch((caught: unknown) => String(caught));
      expect(error).toContain("Controlled session token acquisition or refresh could not be verified");
      expect(error).not.toContain("sensitive");
      if (failure !== "enrollment") expect(enrollment).not.toHaveBeenCalled();
    },
  );

  it("refreshes only independently verified existing sessions and rechecks enrollment before releasing tokens", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(now * 1000);
      const { input, fetcher: reads } = setup();
      const enrollment = vi.fn(async (_identities: Record<AccountType, {
        userId: string; sessionId: string; expiresAt: number;
      }>) => {});
      const fetcher = vi.fn<typeof fetch>(async (url, init) => {
        if (init?.method !== "POST") return reads(url, init);
        const role = roles.find((item) => String(url) === `https://api.clerk.com/v1/sessions/sess_${item}/tokens`);
        expect(role).toBeDefined();
        expect(init.redirect).toBe("error");
        expect(init.headers).toEqual({
          authorization: "Bearer sk_test_fake", "Clerk-API-Version": "2024-10-01",
          "content-type": "application/json",
        });
        expect(init.body).toBe("{}");
        return Response.json({ object: "token", jwt: Date.now() >= (now + 130) * 1000
          ? token(role!, { iat: now + 129, exp: now + 240 }) : token(role!) });
      });
      const provider = await createMarketplaceTokenProvider(sessionConfig(input), enrollment, fetcher);
      expect(enrollment).toHaveBeenCalledOnce();
      expect(provider.identities.band).not.toHaveProperty("token");
      const firstPost = fetcher.mock.calls.findIndex(([, init]) => init?.method === "POST");
      const preflight = fetcher.mock.calls.slice(0, firstPost);
      expect(preflight).toHaveLength(7);
      expect(preflight.map(([url]) => new URL(String(url)).pathname)).toEqual([
        "/v1/instance", "/v1/users", "/v1/sessions/sess_band", "/v1/users",
        "/v1/sessions/sess_promoter", "/v1/users", "/v1/sessions/sess_venue",
      ]);
      expect(enrollment.mock.calls[0][0].band).not.toHaveProperty("token");
      fetcher.mockClear();
      vi.setSystemTime((now + 130) * 1000);
      const [band, venue] = await Promise.all([provider.getAccessToken("band"), provider.getAccessToken("venue")]);
      expect(band).not.toBe(input.tokens.band);
      expect(venue).not.toBe(input.tokens.venue);
      expect(fetcher.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(3);
      expect(enrollment).toHaveBeenCalledTimes(4);
      expect(enrollment.mock.calls[1][0]).toMatchObject({
        band: { sessionId: "sess_band" },
        venue: { sessionId: "sess_venue" },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("rechecks enrollment before reusing a token and fails closed if it was removed", async () => {
    const { input, fetcher: reads } = setup();
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (init?.method !== "POST") return reads(url, init);
      const role = roles.find((item) => String(url).endsWith(`/sessions/sess_${item}/tokens`))!;
      return Response.json({ object: "token", jwt: token(role) });
    });
    const enrollment = vi.fn(async () => {});
    const provider = await createMarketplaceTokenProvider(sessionConfig(input), enrollment, fetcher);
    enrollment.mockRejectedValueOnce(new Error("sensitive enrollment detail"));
    const error = await provider.getAccessToken("band").catch((caught: unknown) => String(caught));
    expect(error).toContain("Controlled session enrollment could not be verified");
    expect(error).not.toContain("sensitive");
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(3);
  });

  it.each(["wrong-session", "wrong-account", "forged", "expired", "outlives-session", "bad-response", "inactive", "revoked-after-mint", "enrollment"])(
    "fails closed without releasing a refreshed token for %s", async (failure) => {
      vi.useFakeTimers();
      try {
        vi.setSystemTime(now * 1000);
        const { input, fetcher: reads } = setup();
        let refreshing = false;
        const enrollment = vi.fn(async () => {
          if (refreshing && failure === "enrollment") throw new Error("sensitive enrollment detail");
        });
        const fetcher = vi.fn<typeof fetch>(async (url, init) => {
          if (init?.method !== "POST") {
            if (refreshing && failure === "inactive" && String(url).endsWith("/sessions/sess_band")) {
              return Response.json({ object: "session", id: "sess_band", user_id: EXISTING_TEST_IDENTITY.accounts.band,
                status: "revoked", actor: null, expire_at: (now + 600) * 1000, abandon_at: (now + 600) * 1000 });
            }
            if (refreshing && failure === "revoked-after-mint" &&
                String(url).endsWith("/sessions/sess_band") &&
                fetcher.mock.calls.some(([, request]) => request?.method === "POST")) {
              return Response.json({ object: "session", id: "sess_band", user_id: EXISTING_TEST_IDENTITY.accounts.band,
                status: "revoked", actor: null, expire_at: (now + 600) * 1000, abandon_at: (now + 600) * 1000 });
            }
            return reads(url, init);
          }
          const role = roles.find((item) => String(url).endsWith(`/sessions/sess_${item}/tokens`))!;
          if (!refreshing) return Response.json({ object: "token", jwt: token(role) });
          if (failure === "bad-response") return Response.json({ object: "other", jwt: "secret" });
          const changes: Record<string, unknown> = { iat: now + 129, exp: now + 240 };
          if (role === "band" && failure === "wrong-session") changes.sid = "sess_other";
          if (role === "band" && failure === "wrong-account") changes.sub = EXISTING_TEST_IDENTITY.accounts.venue;
          if (role === "band" && failure === "expired") changes.exp = now + 120;
          if (role === "band" && failure === "outlives-session") changes.exp = now + 601;
          let jwt = token(role, changes);
          if (role === "band" && failure === "forged") jwt = `${jwt.slice(0, -1)}${jwt.endsWith("A") ? "B" : "A"}`;
          return Response.json({ object: "token", jwt });
        });
        const provider = await createMarketplaceTokenProvider(sessionConfig(input), enrollment, fetcher);
        fetcher.mockClear();
        refreshing = true;
        vi.setSystemTime((now + 130) * 1000);
        const error = await provider.getAccessToken("band").catch((caught: unknown) => String(caught));
        expect(error).toContain("Controlled session token acquisition or refresh could not be verified");
        expect(error).not.toContain("sensitive");
        expect(error).not.toContain(input.tokens.band);
        if (failure === "inactive") expect(fetcher.mock.calls.every(([, init]) => init?.method !== "POST")).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    },
  );
});
