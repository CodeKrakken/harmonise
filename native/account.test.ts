import { describe, expect, it, vi } from "vitest";

import type { HasuraClient } from "../backend/hasura/hasuraClient";
import { loadAccount } from "./account";

describe("native account provisioning", () => {
  it.each(["band", "promoter", "venue"] as const)(
    "loads or provisions the %s account once for concurrent callers",
    async (accountType) => {
      let exists = false;
      const request = vi.fn(async (query: string, variables?: Record<string, unknown>): Promise<unknown> => {
        if (query.includes("AccountById")) {
          return {
            user_accounts_by_pk: exists
              ? { id: "user-1", name: "Artist", email: "artist@example.com", account_type: accountType }
              : null,
          };
        }
        exists = true;
        return {
          insert_user_accounts_one: { id: "user-1" },
          insert_profiles_one: { id: "user-1" },
          [`insert_${accountType}_profiles_one`]: { profile_id: "user-1" },
        };
      });
      const client: HasuraClient = {
        request: async <Data,>(query: string, variables?: Record<string, unknown>): Promise<Data> =>
          await request(query, variables) as Data,
      };
      const identity = {
        id: "user-1",
        email: "artist@example.com",
        firstName: "Artist",
        metadata: { username: "Artist", accountType },
      };
      const [first, second] = await Promise.all([
        loadAccount(client, "https://example.com", identity),
        loadAccount(client, "https://example.com", identity),
      ]);
      expect(first).toEqual(second);
      expect(request.mock.calls.filter(([query]) => query.includes("mutation ProvisionAccount"))).toHaveLength(1);
      const mutation = request.mock.calls.find(([query]) => query.includes("mutation ProvisionAccount"));
      expect(mutation?.[0]).toContain(`insert_${accountType}_profiles_one`);
      expect(mutation?.[1]).toMatchObject({
        account: { name: "Artist", account_type: accountType },
        profile: { account_type: accountType },
      });
      await loadAccount(client, "https://example.com", identity);
      expect(request.mock.calls.filter(([query]) => query.includes("mutation ProvisionAccount"))).toHaveLength(1);
    },
  );

  it("checks for an account again after an ambiguous provisioning failure", async () => {
    let exists = false;
    const request = vi.fn(async (query: string): Promise<unknown> => {
      if (query.includes("AccountById")) {
        return { user_accounts_by_pk: exists
          ? { id: "retry-user", name: "Artist", email: "artist@example.com", account_type: "band" }
          : null };
      }
      exists = true;
      throw new Error("The response was lost.");
    });
    const client: HasuraClient = {
      request: async <Data,>(query: string): Promise<Data> => await request(query) as Data,
    };
    const identity = {
      id: "retry-user", email: "artist@example.com", firstName: "Artist",
      metadata: { username: "Artist", accountType: "band" },
    };
    await expect(loadAccount(client, "https://example.com", identity))
      .rejects.toThrow("The response was lost.");
    await expect(loadAccount(client, "https://example.com", identity))
      .resolves.toMatchObject({ id: "retry-user" });
    expect(request.mock.calls.filter(([query]) => query.includes("mutation ProvisionAccount"))).toHaveLength(1);
  });

  it("uses Clerk's display-name metadata when no username or first name is present", async () => {
    let provisionedUsername = "";
    const request = vi.fn(async (query: string, variables?: Record<string, unknown>): Promise<unknown> => {
      if (query.includes("AccountById")) return { user_accounts_by_pk: null };
      const account = variables?.account as { name?: string };
      provisionedUsername = account.name ?? "";
      return {
        insert_user_accounts_one: { id: "metadata-user" },
        insert_profiles_one: { id: "metadata-user" },
        insert_venue_profiles_one: { profile_id: "metadata-user" },
      };
    });
    const client: HasuraClient = {
      request: async <Data,>(query: string, variables?: Record<string, unknown>): Promise<Data> =>
        await request(query, variables) as Data,
    };

    await loadAccount(client, "https://example.com", {
      id: "metadata-user",
      email: "venue@example.com",
      firstName: null,
      metadata: { accountType: "venue", name: "Metadata Venue" },
    });

    expect(provisionedUsername).toBe("Metadata Venue");
  });

  it("fails closed when Clerk metadata cannot identify a valid account", async () => {
    const request = vi.fn(async (query: string): Promise<unknown> => {
      if (query.includes("AccountById")) return { user_accounts_by_pk: null };
      throw new Error("Account provisioning must not be attempted.");
    });
    const client: HasuraClient = {
      request: async <Data,>(query: string): Promise<Data> => await request(query) as Data,
    };

    await expect(loadAccount(client, "https://example.com", {
      id: "invalid-user",
      email: "artist@example.com",
      firstName: null,
      metadata: { accountType: "unknown", username: "Artist" },
    })).rejects.toThrow("no Harmonise account");
    expect(request).toHaveBeenCalledOnce();
  });
});
