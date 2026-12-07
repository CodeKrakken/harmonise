import { createAccountProfileStore } from "../backend/hasura/accountProfileStore";
import type { HasuraClient } from "../backend/hasura/hasuraClient";
import type { AccountType, LocalAccount } from "../shared.types";

type AccountIdentity = {
  id: string;
  email: string | undefined;
  firstName: string | null;
  metadata: Record<string, unknown>;
};

const pendingAccounts = new Map<string, Promise<LocalAccount>>();

function accountType(value: unknown): value is AccountType {
  return value === "band" || value === "promoter" || value === "venue";
}

function loadAccount(
  client: HasuraClient,
  endpoint: string,
  identity: AccountIdentity,
): Promise<LocalAccount> {
  const key = JSON.stringify([endpoint, identity.id]);
  const pending = pendingAccounts.get(key);
  if (pending) {
    return pending;
  }

  const store = createAccountProfileStore(client);
  const request = (async () => {
    const existing = await store.getAccountById(identity.id);
    if (existing) {
      return existing;
    }
    const type = identity.metadata.accountType;
    const username = typeof identity.metadata.username === "string"
      ? identity.metadata.username
      : identity.firstName ?? (typeof identity.metadata.name === "string" ? identity.metadata.name : undefined);
    if (!accountType(type) || !username?.trim() || !identity.email) {
      throw new Error("This Clerk user has no Harmonise account. Register to create a profile.");
    }
    return store.provisionAccount({
      id: identity.id,
      username,
      email: identity.email,
      accountType: type,
    });
  })().finally(() => {
    pendingAccounts.delete(key);
  });
  pendingAccounts.set(key, request);
  return request;
}

export { loadAccount };
export type { AccountIdentity };
