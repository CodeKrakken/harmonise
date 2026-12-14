import type { VerificationReaders } from "./disposableVerification";

const API = "https://api.clerk.com/v1";
const PAGE_SIZE = 100;

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Clerk returned incomplete user evidence.");
  }
  return value as Record<string, unknown>;
}

async function clerkRead(path: string, secretKey: string | undefined, fetcher: typeof fetch): Promise<unknown> {
  if (!secretKey?.trim()) throw new Error("Clerk API credentials are required.");
  let response: Response;
  try {
    response = await fetcher(`${API}${path}`, {
      method: "GET",
      headers: { authorization: `Bearer ${secretKey}`, "Clerk-API-Version": "2024-10-01" },
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error("Clerk request failed.");
  }
  if (!response.ok) throw new Error(`Clerk request failed (${response.status}).`);
  try {
    return await response.json();
  } catch {
    throw new Error("Clerk returned invalid evidence.");
  }
}

function parseUser(value: unknown): { id: string; emails: string[]; primaryEmail: string } {
  const user = object(value);
  if (user.object !== "user" || typeof user.id !== "string" ||
      !/^user_[A-Za-z0-9]+$/.test(user.id) ||
      typeof user.primary_email_address_id !== "string" ||
      !Array.isArray(user.email_addresses) || user.email_addresses.length === 0) {
    throw new Error("Clerk returned incomplete user evidence.");
  }
  const addresses = user.email_addresses.map((value: unknown) => {
    const address = object(value);
    if (address.object !== "email_address" || typeof address.id !== "string" || !address.id ||
        typeof address.email_address !== "string" || !/^[^\s@]+@[^\s@]+$/.test(address.email_address)) {
      throw new Error("Clerk returned incomplete user evidence.");
    }
    return { id: address.id, email: address.email_address };
  });
  if (new Set(addresses.map((address) => address.id)).size !== addresses.length ||
      new Set(addresses.map((address) => address.email.toLowerCase())).size !== addresses.length) {
    throw new Error("Clerk returned duplicate email evidence.");
  }
  const primary = addresses.filter((address) => address.id === user.primary_email_address_id);
  if (primary.length !== 1) throw new Error("Clerk returned incomplete primary email evidence.");
  return { id: user.id, emails: addresses.map((address) => address.email), primaryEmail: primary[0].email };
}

function createClerkFixtureReader(
  secretKey: string | undefined,
  fetcher: typeof fetch = fetch,
): VerificationReaders["clerkFixture"] {
  return async (email) => {
    if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw new Error("Clerk fixture email is invalid.");
    const payload = await clerkRead(`/users?email_address=${encodeURIComponent(email)}`, secretKey, fetcher);
    if (!Array.isArray(payload) || payload.length !== 1) {
      throw new Error("Clerk fixture lookup is missing or ambiguous.");
    }
    const user = parseUser(payload[0]);
    if (user.primaryEmail.toLowerCase() !== email.toLowerCase()) {
      throw new Error("Clerk fixture primary email does not match.");
    }
    return user;
  };
}

function createClerkInstanceReader(
  secretKey: string | undefined,
  fetcher: typeof fetch = fetch,
): VerificationReaders["clerkInstance"] {
  return async () => {
    const instance = object(await clerkRead("/instance", secretKey, fetcher));
    if (instance.object !== "instance" || typeof instance.id !== "string" || !instance.id.trim() ||
        (instance.environment_type !== "development" && instance.environment_type !== "production")) {
      throw new Error("Clerk returned incomplete instance evidence.");
    }
    return { id: instance.id, development: instance.environment_type === "development" };
  };
}

function createClerkSessionReader(
  secretKey: string | undefined,
  fetcher: typeof fetch = fetch,
): (sessionId: string, expectedUserId: string) => Promise<{ id: string; userId: string; expiresAt: number }> {
  return async (sessionId, expectedUserId) => {
    if (!secretKey?.startsWith("sk_test_")) {
      throw new Error("Clerk Development credentials are required.");
    }
    if (!/^sess_[A-Za-z0-9]+$/.test(sessionId) || !/^user_[A-Za-z0-9]+$/.test(expectedUserId)) {
      throw new Error("Clerk session identity is invalid.");
    }
    const session = object(await clerkRead(`/sessions/${encodeURIComponent(sessionId)}`, secretKey, fetcher));
    const now = Date.now();
    if (session.object !== "session" || session.id !== sessionId ||
        session.user_id !== expectedUserId || session.status !== "active" ||
        session.actor !== null ||
        typeof session.expire_at !== "number" || !Number.isSafeInteger(session.expire_at) ||
        typeof session.abandon_at !== "number" || !Number.isSafeInteger(session.abandon_at) ||
        session.expire_at <= now || session.abandon_at <= now) {
      throw new Error("Clerk session is inactive, expired, impersonated or does not match.");
    }
    return { id: sessionId, userId: expectedUserId, expiresAt: Math.min(session.expire_at, session.abandon_at) };
  };
}

function createClerkUsersReader(
  secretKey: string | undefined,
  fetcher: typeof fetch = fetch,
): VerificationReaders["clerkUsers"] {
  return async (cursor) => {
    if (cursor !== null && !/^user_[A-Za-z0-9]+$/.test(cursor)) {
      throw new Error("Clerk user cursor is invalid.");
    }
    const query = new URLSearchParams({ limit: String(PAGE_SIZE), order_by: "+created_at" });
    if (cursor !== null) query.set("starting_after", cursor);
    const payload = await clerkRead(`/users?${query}`, secretKey, fetcher);
    if (!Array.isArray(payload) || payload.length > PAGE_SIZE) {
      throw new Error("Clerk returned incomplete user inventory evidence.");
    }
    const users = payload.map(parseUser);
    if (new Set(users.map((user) => user.id)).size !== users.length) {
      throw new Error("Clerk returned duplicate users.");
    }
    return {
      users: users.map(({ id, emails }) => ({ id, emails })),
      next: users.length === PAGE_SIZE ? users[users.length - 1].id : null,
    };
  };
}

export { createClerkFixtureReader, createClerkInstanceReader, createClerkSessionReader, createClerkUsersReader };
