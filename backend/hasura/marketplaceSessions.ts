import { createPublicKey, verify } from "node:crypto";
import type { AccountType } from "../../shared.types";
import { createClerkFixtureReader, createClerkInstanceReader, createClerkSessionReader } from "./clerkFixtureReader.ts";
import { EXISTING_TEST_IDENTITY } from "./disposableLedger.ts";

const ISSUER = `https://${EXISTING_TEST_IDENTITY.clerk.domain}`;
const roles: AccountType[] = ["band", "promoter", "venue"];
type SessionIdentity = { userId: string; sessionId: string; token: string; expiresAt: number };
type SessionBinding = Pick<SessionIdentity, "userId" | "sessionId" | "expiresAt">;
type MarketplaceSessionConfig = {
  sessionIds: Record<AccountType, string>;
  emails: Record<AccountType, string>;
  secretKey: string;
  instanceId: string;
};

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid session token.");
  return value as Record<string, unknown>;
}

function decode(part: string): Buffer {
  if (!part || !/^[A-Za-z0-9_-]+$/.test(part)) throw new Error("Invalid session token.");
  const bytes = Buffer.from(part, "base64url");
  if (bytes.toString("base64url") !== part) throw new Error("Invalid session token.");
  return bytes;
}

function parseToken(token: string) {
  if (typeof token !== "string" || token.length > 16_384) throw new Error("Invalid session token.");
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Invalid session token.");
  try {
    const header = object(JSON.parse(decode(parts[0]).toString("utf8")));
    const payload = object(JSON.parse(decode(parts[1]).toString("utf8")));
    if (header.alg !== "RS256" || typeof header.kid !== "string" ||
        !/^[A-Za-z0-9_-]{1,200}$/.test(header.kid) ||
        Object.keys(header).some((key) => !["alg", "kid", "typ", "cat", "oiat"].includes(key)) ||
        (header.typ !== undefined && header.typ !== "JWT") ||
        (header.cat !== undefined && (typeof header.cat !== "string" || header.cat.length === 0 || header.cat.length > 200)) ||
        (header.oiat !== undefined && (typeof header.oiat !== "number" ||
          !Number.isSafeInteger(header.oiat) || header.oiat < 0))) {
      throw new Error("Invalid session token.");
    }
    return { header, payload, signed: Buffer.from(`${parts[0]}.${parts[1]}`), signature: decode(parts[2]) };
  } catch {
    throw new Error("Invalid session token.");
  }
}

async function verifiedMarketplaceSessions(
  input: {
    tokens: Record<AccountType, string>;
    emails: Record<AccountType, string>;
    secretKey: string;
    instanceId: string;
  },
  fetcher: typeof fetch = fetch,
): Promise<Record<AccountType, SessionIdentity>> {
  if (!/^sk_test_\S+$/.test(input.secretKey) || !/^ins_[A-Za-z0-9]+$/.test(input.instanceId)) {
    throw new Error("Invalid controlled-session configuration.");
  }
  const parsed = roles.map((role) => parseToken(input.tokens[role]));
  const validated = await verifyTokens(parsed, input.tokens, fetcher);
  if (new Set(validated.map((identity) => identity.sessionId)).size !== 3) {
    throw new Error("Controlled sessions must be distinct.");
  }

  const instance = await createClerkInstanceReader(input.secretKey, fetcher)();
  if (instance.id !== input.instanceId || !instance.development) {
    throw new Error("Controlled Clerk instance mismatch.");
  }
  for (const [index, role] of roles.entries()) {
    const identity = validated[index];
    const user = await createClerkFixtureReader(input.secretKey, fetcher)(input.emails[role]);
    if (user.id !== identity.userId) throw new Error("Controlled Clerk account mismatch.");
    const session = await createClerkSessionReader(input.secretKey, fetcher)(identity.sessionId, identity.userId);
    if (identity.expiresAt > session.expiresAt || identity.expiresAt <= Date.now()) {
      throw new Error("Controlled session token is expired or outlives its session.");
    }
  }
  if (validated.some((identity) => identity.expiresAt <= Date.now())) {
    throw new Error("Controlled session token expired during verification.");
  }
  return { band: validated[0], promoter: validated[1], venue: validated[2] };
}

async function verifyTokens(
  parsed: ReturnType<typeof parseToken>[],
  tokens: Record<AccountType, string>,
  fetcher: typeof fetch,
): Promise<SessionIdentity[]> {
  let keys: unknown;
  try {
    const response = await fetcher(`${ISSUER}/.well-known/jwks.json`, {
      method: "GET", redirect: "error", signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error();
    const text = await response.text();
    if (text.length > 100_000) throw new Error();
    keys = object(JSON.parse(text)).keys;
  } catch {
    throw new Error("Could not verify session signing keys.");
  }
  if (!Array.isArray(keys) || keys.length === 0 || keys.length > 100) {
    throw new Error("Could not verify session signing keys.");
  }
  const now = Date.now();
  const validated = parsed.map(({ header, payload, signed, signature }, index) => {
    try {
      const matches = keys.filter((value) => {
        const key = object(value);
        return key.kid === header.kid;
      });
      if (matches.length !== 1) throw new Error();
      const jwk = object(matches[0]);
      if (jwk.kty !== "RSA" || (jwk.alg !== undefined && jwk.alg !== "RS256") ||
          (jwk.use !== undefined && jwk.use !== "sig") ||
          (jwk.key_ops !== undefined && (!Array.isArray(jwk.key_ops) ||
            jwk.key_ops.length !== 1 || jwk.key_ops[0] !== "verify")) ||
          typeof jwk.n !== "string" || typeof jwk.e !== "string" || "d" in jwk) throw new Error();
      const key = createPublicKey({ key: { kty: "RSA", n: jwk.n, e: jwk.e }, format: "jwk" });
      if ((key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048 ||
          !verify("RSA-SHA256", signed, key, signature)) throw new Error();
      const role = roles[index];
      if (payload.iss !== ISSUER || payload.sub !== EXISTING_TEST_IDENTITY.accounts[role] ||
          typeof payload.sid !== "string" || !/^sess_[A-Za-z0-9]+$/.test(payload.sid) ||
          typeof payload.exp !== "number" || !Number.isSafeInteger(payload.exp) || payload.exp * 1000 <= now ||
          typeof payload.iat !== "number" || !Number.isSafeInteger(payload.iat) || payload.iat * 1000 > now ||
          (payload.nbf !== undefined && (typeof payload.nbf !== "number" ||
            !Number.isSafeInteger(payload.nbf) || payload.nbf * 1000 > now))) throw new Error();
      return { userId: payload.sub, sessionId: payload.sid, token: tokens[role], expiresAt: payload.exp * 1000 };
    } catch {
      throw new Error("Invalid controlled session token.");
    }
  });
  return validated;
}

async function createMarketplaceTokenProvider(
  input: MarketplaceSessionConfig,
  verifyEnrollment: (identities: Record<AccountType, SessionBinding>) => Promise<void>,
  fetcher: typeof fetch = fetch,
): Promise<{ identities: Record<AccountType, SessionBinding>; getAccessToken: (role: AccountType) => Promise<string> }> {
  const config = { ...input, sessionIds: { ...input.sessionIds }, emails: { ...input.emails } };
  if (!/^sk_test_\S+$/.test(config.secretKey) || !/^ins_[A-Za-z0-9]+$/.test(config.instanceId) ||
      roles.some((role) => typeof config.sessionIds[role] !== "string" ||
        !/^sess_[A-Za-z0-9]+$/.test(config.sessionIds[role])) ||
      new Set(roles.map((role) => config.sessionIds[role])).size !== 3) {
    throw new Error("Invalid controlled-session configuration.");
  }
  const enrolled = Object.fromEntries(roles.map((role) => [role, {
    userId: EXISTING_TEST_IDENTITY.accounts[role], sessionId: config.sessionIds[role],
  }])) as Record<AccountType, Pick<SessionIdentity, "userId" | "sessionId">>;
  const bindings = (identities: Record<AccountType, SessionIdentity>) =>
    Object.fromEntries(roles.map((role) => [role, {
      userId: identities[role].userId, sessionId: identities[role].sessionId, expiresAt: identities[role].expiresAt,
    }])) as Record<AccountType, SessionBinding>;

  async function acquire(current?: Record<AccountType, SessionIdentity>): Promise<Record<AccountType, SessionIdentity>> {
    const changed = roles.filter((role) => !current || current[role].expiresAt <= Date.now() + 30_000);
    if (!changed.length && current) return current;
    try {
      const instance = await createClerkInstanceReader(config.secretKey, fetcher)();
      if (instance.id !== config.instanceId || !instance.development) throw new Error();
      for (const role of roles) {
        const identity = enrolled[role];
        const user = await createClerkFixtureReader(config.secretKey, fetcher)(config.emails[role]);
        if (user.id !== identity.userId) throw new Error();
        await createClerkSessionReader(config.secretKey, fetcher)(identity.sessionId, identity.userId);
      }
      const tokens = Object.fromEntries(roles.map((role) => [role, current?.[role].token ?? ""])) as Record<AccountType, string>;
      for (const role of changed) {
        const identity = enrolled[role];
        const response = await fetcher(`https://api.clerk.com/v1/sessions/${identity.sessionId}/tokens`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${config.secretKey}`, "Clerk-API-Version": "2024-10-01",
            "content-type": "application/json",
          },
          body: "{}", redirect: "error", signal: AbortSignal.timeout(15_000),
        });
        if (!response.ok) throw new Error();
        const text = await response.text();
        if (text.length > 20_000) throw new Error();
        const result = object(JSON.parse(text));
        if (result.object !== "token" || typeof result.jwt !== "string") throw new Error();
        tokens[role] = result.jwt;
      }
      const validated = await verifyTokens(roles.map((role) => parseToken(tokens[role])), tokens, fetcher);
      const next = Object.fromEntries(roles.map((role, index) => [role, validated[index]])) as Record<AccountType, SessionIdentity>;
      for (const role of roles) {
        const identity = next[role];
        if (identity.userId !== enrolled[role].userId || identity.sessionId !== enrolled[role].sessionId) throw new Error();
        const session = await createClerkSessionReader(config.secretKey, fetcher)(identity.sessionId, identity.userId);
        if (identity.expiresAt > session.expiresAt || identity.expiresAt <= Date.now()) throw new Error();
      }
      await verifyEnrollment(bindings(next));
      if (roles.some((role) => next[role].expiresAt <= Date.now())) throw new Error();
      return next;
    } catch {
      throw new Error("Controlled session token acquisition or refresh could not be verified.");
    }
  }

  let current = await acquire();
  const initial = bindings(current);
  let pending: Promise<void> = Promise.resolve();
  return {
    identities: initial,
    getAccessToken: async (role) => {
      if (!roles.includes(role)) throw new Error("Invalid controlled session role.");
      const operation = pending.then(async () => {
        current = await acquire(current);
        try {
          await verifyEnrollment(bindings(current));
          if (roles.some((item) => current[item].expiresAt <= Date.now())) throw new Error();
        } catch {
          throw new Error("Controlled session enrollment could not be verified.");
        }
      });
      pending = operation.catch(() => {});
      await operation;
      if (current[role].expiresAt <= Date.now()) throw new Error("Controlled session token is unavailable or expired.");
      return current[role].token;
    },
  };
}

function requireVerifiedMarketplaceProvenance(): void {
  throw new Error("Marketplace active-run, provenance verification and cleanup are not integrated.");
}

export { createMarketplaceTokenProvider, requireVerifiedMarketplaceProvenance, verifiedMarketplaceSessions };
export type { SessionBinding, SessionIdentity };
