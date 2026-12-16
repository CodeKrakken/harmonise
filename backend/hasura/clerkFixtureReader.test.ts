// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createClerkFixtureReader, createClerkInstanceReader, createClerkSessionReader, createClerkUsersReader } from "./clerkFixtureReader";

const email = "fixture@example.test";
const user = {
  object: "user", id: "user_fixture", primary_email_address_id: "idn_primary",
  email_addresses: [{ object: "email_address", id: "idn_primary", email_address: email }],
};

function fetchResponse(payload: unknown, status = 200) {
  return vi.fn<typeof fetch>(async () => Response.json(payload, { status }));
}

describe("Clerk fixture reader", () => {
  it("retrieves a user and verifies the primary email without persisting credentials", async () => {
    const fetcher = fetchResponse([user]);
    await expect(createClerkFixtureReader("test-secret", fetcher)(email)).resolves.toEqual({
      id: user.id, emails: [email], primaryEmail: email,
    });
    const [input, init] = fetcher.mock.calls[0];
    const url = new URL(String(input));
    expect(url.origin).toBe("https://api.clerk.com");
    expect(url.pathname).toBe("/v1/users");
    expect(url.searchParams.get("email_address")).toBe(email);
    expect(init?.method).toBe("GET");
    expect(init?.headers).toEqual({ authorization: "Bearer test-secret", "Clerk-API-Version": "2024-10-01" });
    expect(init?.redirect).toBe("error");
  });

  it("rejects missing credentials before making a request", async () => {
    const fetcher = fetchResponse([user]);
    await expect(createClerkFixtureReader(undefined, fetcher)(email)).rejects.toThrow(/credentials/);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rejects invalid email addresses and non-object user evidence", async () => {
    const fetcher = fetchResponse([null]);
    await expect(createClerkFixtureReader("test-secret", fetcher)("invalid-email"))
      .rejects.toThrow("Clerk fixture email is invalid.");
    expect(fetcher).not.toHaveBeenCalled();
    await expect(createClerkFixtureReader("test-secret", fetcher)(email))
      .rejects.toThrow("Clerk returned incomplete user evidence.");
  });

  it("rejects authentication failures, insufficient permissions and sanitized transport errors", async () => {
    for (const status of [401, 403]) {
      await expect(createClerkFixtureReader("test-secret", fetchResponse({}, status))(email))
        .rejects.toThrow(`(${status})`);
    }
    const fetcher = vi.fn<typeof fetch>(async () => { throw new Error("test-secret"); });
    await expect(createClerkFixtureReader("test-secret", fetcher)(email))
      .rejects.toThrow(/^Clerk request failed\.$/);
  });

  describe("Clerk authenticated instance and inventory readers", () => {
    it("reads a matching active Development session from the Backend API", async () => {
      const now = Date.now();
      const session = {
        object: "session", id: "sess_test", user_id: "user_fixture", status: "active",
        actor: null, expire_at: now + 60_000, abandon_at: now + 30_000,
      };
      const fetcher = fetchResponse(session);
      await expect(createClerkSessionReader("sk_test_secret", fetcher)(session.id, session.user_id))
        .resolves.toEqual({ id: session.id, userId: session.user_id, expiresAt: session.abandon_at });
      expect(String(fetcher.mock.calls[0][0])).toBe("https://api.clerk.com/v1/sessions/sess_test");
      expect(fetcher.mock.calls[0][1]?.redirect).toBe("error");
    });

    it("rejects foreign, inactive, expired, impersonated or incomplete sessions", async () => {
      const now = Date.now();
      const session = {
        object: "session", id: "sess_test", user_id: "user_fixture", status: "active",
        actor: null, expire_at: now + 60_000, abandon_at: now + 60_000,
      };
      for (const invalid of [
        { ...session, id: "sess_other" }, { ...session, user_id: "user_other" },
        { ...session, status: "revoked" }, { ...session, expire_at: now - 1 },
        { ...session, abandon_at: now - 1 }, { ...session, actor: { sub: "user_other" } },
        { ...session, actor: undefined }, { ...session, expire_at: "invalid" },
      ]) {
        await expect(createClerkSessionReader("sk_test_secret", fetchResponse(invalid))("sess_test", "user_fixture"))
          .rejects.toThrow(/session/);
      }
      const fetcher = fetchResponse(session);
      await expect(createClerkSessionReader("sk_live_secret", fetcher)("sess_test", "user_fixture")).rejects.toThrow();
      await expect(createClerkSessionReader("sk_test_secret", fetcher)("../sessions", "user_fixture")).rejects.toThrow();
      expect(fetcher).not.toHaveBeenCalled();
    });

    it("reads the current instance from Clerk and preserves its environment", async () => {
      const fetcher = fetchResponse({ object: "instance", id: "ins_approved", environment_type: "development" });
      await expect(createClerkInstanceReader("test-secret", fetcher)()).resolves.toEqual({
        id: "ins_approved", development: true,
      });
      expect(String(fetcher.mock.calls[0][0])).toBe("https://api.clerk.com/v1/instance");
      const production = fetchResponse({ object: "instance", id: "ins_other", environment_type: "production" });
      await expect(createClerkInstanceReader("test-secret", production)()).resolves.toEqual({
        id: "ins_other", development: false,
      });
    });

    it("fails closed for missing credentials, insufficient permissions and incomplete instance data", async () => {
      const fetcher = fetchResponse({});
      await expect(createClerkInstanceReader(undefined, fetcher)()).rejects.toThrow(/credentials/);
      expect(fetcher).not.toHaveBeenCalled();
      for (const status of [401, 403]) {
        await expect(createClerkInstanceReader("test-secret", fetchResponse({}, status))()).rejects.toThrow(`(${status})`);
        await expect(createClerkUsersReader("test-secret", fetchResponse({}, status))(null)).rejects.toThrow(`(${status})`);
      }
      for (const payload of [{}, { object: "instance", id: "", environment_type: "development" },
        { object: "instance", id: "ins_1", environment_type: "test" }]) {
        await expect(createClerkInstanceReader("test-secret", fetchResponse(payload))()).rejects.toThrow(/incomplete/);
      }
    });

    it("uses the last user ID to enumerate pages and reads all emails", async () => {
      const page = Array.from({ length: 100 }, (_, index) => ({
        ...user, id: `user_${index}`,
      }));
      const fetcher = vi.fn<typeof fetch>(async (input) => {
        const url = new URL(String(input));
        expect(url.searchParams.get("limit")).toBe("100");
        expect(url.searchParams.get("order_by")).toBe("+created_at");
        return Response.json(url.searchParams.has("starting_after") ? [user] : page);
      });
      const read = createClerkUsersReader("test-secret", fetcher);
      const first = await read(null);
      expect(first.users).toHaveLength(100);
      expect(first.next).toBe("user_99");
      await expect(read(first.next)).resolves.toEqual({ users: [{ id: user.id, emails: [email] }], next: null });
      expect(new URL(String(fetcher.mock.calls[1][0])).searchParams.get("starting_after")).toBe("user_99");
    });

    it("rejects malformed, duplicate or incomplete user pages and invalid cursors", async () => {
      for (const payload of [{ data: [user] }, [user, user], [{ ...user, email_addresses: [] }],
        [{ ...user, primary_email_address_id: null }], Array(101).fill(user)]) {
        await expect(createClerkUsersReader("test-secret", fetchResponse(payload))(null)).rejects.toThrow();
      }
      const fetcher = fetchResponse([]);
      await expect(createClerkUsersReader("test-secret", fetcher)("invalid")).rejects.toThrow(/cursor/);
      expect(fetcher).not.toHaveBeenCalled();
    });
  });

  it("rejects missing, duplicate and malformed identities", async () => {
    const invalid = [
      [],
      [user, user],
      [{ ...user, id: "invalid" }],
      [{ ...user, primary_email_address_id: null }],
      [{ ...user, primary_email_address_id: "idn_other" }],
      [{ ...user, email_addresses: [] }],
      [{ ...user, email_addresses: [...user.email_addresses, ...user.email_addresses] }],
      [{ ...user, email_addresses: [{ ...user.email_addresses[0], email_address: "other@example.test" }] }],
    ];
    for (const payload of invalid) {
      await expect(createClerkFixtureReader("test-secret", fetchResponse(payload))(email)).rejects.toThrow();
    }
    const invalidJson = vi.fn<typeof fetch>(async () => new Response("not json"));
    await expect(createClerkFixtureReader("test-secret", invalidJson)(email)).rejects.toThrow(/invalid/);
  });
});
