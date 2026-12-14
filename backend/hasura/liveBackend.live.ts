// Live integration tests. Run only through `npm run test:live` against the
// verified test Hasura project, Neon database and Clerk Development instance.
import { beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

import type { AccountType, LocalAccount, Profile } from "../../shared.types";
import { createAccountProfileStore } from "./accountProfileStore";
import { createClerkTokenSource } from "./clerkTokens";
import type { TokenIdentity } from "./clerkTokens";
import { createHasuraClient } from "./hasuraClient";
import { checkIsolatedAccountProfileIsolation, checkIsolatedPermissions } from "./isolatedProbe";
import { loadLiveTestConfig } from "./liveTestConfig";
import { refuseUnpreparedLiveTests } from "./isolatedTestGuard";

refuseUnpreparedLiveTests();
const config = loadLiveTestConfig((path) => readFileSync(path, "utf8"));
const tokens = createClerkTokenSource(config.clerkSecretKey);
const roles: AccountType[] = ["band", "promoter", "venue"];
const edit = "Live test profile edit";

type GraphQLResult = { status: number; body: { data?: Record<string, unknown>; errors?: { message: string }[] } };

async function graphql(query: string, headers: Record<string, string> = {}): Promise<GraphQLResult> {
  const response = await fetch(config.endpoint, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ query }),
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  return { status: response.status, body: await response.json() };
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

async function identities(): Promise<Record<AccountType, TokenIdentity>> {
  const minted = await Promise.all(roles.map((role) => tokens.mint(config.emails[role])));
  return { band: minted[0], promoter: minted[1], venue: minted[2] };
}

function storeFor(identity: TokenIdentity) {
  return createAccountProfileStore(createHasuraClient({
    endpoint: config.endpoint,
    getAccessToken: async () => identity.token,
  }));
}

function accountFor(role: AccountType, identity: TokenIdentity): LocalAccount {
  return { id: identity.userId, username: `Live ${role}`, email: config.emails[role], accountType: role };
}

function edited(profile: Profile): Profile {
  const common = { location: "Live test location", description: edit };
  if (profile.accountType === "band") {
    return { ...profile, ...common, socialLinks: [{ label: "Live", url: "https://example.test/live-band" }] };
  }
  if (profile.accountType === "promoter") return { ...profile, ...common, typicalEventSizes: "Live capacity" };
  return { ...profile, ...common, capacity: 42 };
}

// The app's account-loading effect: look up first, provision only when absent.
async function findOrProvision(role: AccountType, identity: TokenIdentity): Promise<LocalAccount> {
  const store = storeFor(identity);
  const existing = await store.getAccountById(identity.userId);
  if (existing) return existing;
  await store.provisionAccount(accountFor(role, identity));
  const created = await store.getAccountById(identity.userId);
  if (!created) throw new Error("Provisioned account was not readable.");
  return created;
}

let current: Record<AccountType, TokenIdentity>;

beforeAll(async () => {
  current = await identities();
});

describe("live Clerk Development tokens and Hasura test project", () => {
  it("issues distinct identities whose tokens Hasura accepts", async () => {
    expect(new Set(roles.map((role) => current[role].userId)).size).toBe(3);
    for (const role of roles) {
      const result = await graphql("query { __typename }", bearer(current[role].token));
      expect(result.body.errors).toBeUndefined();
      expect(result.body.data?.__typename).toBe("query_root");
    }
  });

  it("rejects tampered, garbage and missing tokens", async () => {
    const tampered = `${current.band.token.slice(0, -4)}AAAA`;
    for (const token of [tampered, "not.a.jwt"]) {
      const result = await graphql("query { user_accounts { id } }", bearer(token));
      expect(result.body.errors?.[0]?.message).toMatch(/JWT|Malformed|verify/i);
    }
    const anonymous = await graphql("query { user_accounts { id } }");
    expect(anonymous.body.errors?.[0]?.message).toContain("user_accounts");
  });
});

describe("live account provisioning, profiles and permissions", () => {
  it("provisions each account type once with the Clerk user ID", async () => {
    for (const role of roles) {
      const account = await findOrProvision(role, current[role]);
      expect(account.id).toBe(current[role].userId);
      expect(account.accountType).toBe(role);
      const profile = await storeFor(current[role]).getProfileById(current[role].userId);
      expect(profile?.accountType).toBe(role);
    }
  });

  it("does not provision again when an account already exists", async () => {
    for (const role of roles) {
      const before = await graphql("query { user_accounts { id } }", bearer(current[role].token));
      await findOrProvision(role, current[role]);
      await findOrProvision(role, current[role]);
      const after = await graphql("query { user_accounts { id } }", bearer(current[role].token));
      expect(after.body.data).toEqual(before.body.data);
      expect(after.body.data?.user_accounts).toEqual([{ id: current[role].userId }]);
    }
    await expect(storeFor(current.band).provisionAccount(accountFor("band", current.band)))
      .rejects.toThrow(/unique|duplicate|constraint/i);
  });

  it("creates, edits and reads role-specific profiles", async () => {
    for (const role of roles) {
      const store = storeFor(current[role]);
      const profile = await store.getProfileById(current[role].userId);
      if (!profile) throw new Error("Profile missing.");
      await store.saveProfile(edited(profile));
      const saved = await store.getProfileById(current[role].userId);
      expect(saved).toMatchObject({ id: current[role].userId, accountType: role, description: edit });
      if (saved?.accountType === "band") expect(saved.socialLinks[0].url).toBe("https://example.test/live-band");
      if (saved?.accountType === "promoter") expect(saved.typicalEventSizes).toBe("Live capacity");
      if (saved?.accountType === "venue") expect(saved.capacity).toBe(42);
    }
  });

  it("limits private account rows to their owner for every account type", async () => {
    for (const role of roles) {
      const result = await graphql("query { user_accounts { id email } }", bearer(current[role].token));
      expect(result.body.data?.user_accounts).toEqual([
        { id: current[role].userId, email: config.emails[role] },
      ]);
    }
    for (const [first, second] of [["band", "promoter"], ["promoter", "venue"], ["venue", "band"]] as const) {
      await checkIsolatedAccountProfileIsolation("YES_ISOLATED_ONLY", config.endpoint, {
        firstId: current[first].userId,
        secondId: current[second].userId,
        firstToken: current[first].token,
        secondToken: current[second].token,
        firstProfileDescription: edit,
        secondProfileDescription: edit,
      });
    }
  });

  it("denies anonymous reservation reads and allows authenticated ones", async () => {
    await checkIsolatedPermissions("YES_ISOLATED_ONLY", config.endpoint, current.band.token);
  });

  it("rejects writes to another account's data", async () => {
    const victim = current.promoter.userId;
    const attacks = [
      `mutation { update_profiles(where: {id: {_eq: "${victim}"}}, _set: {description: "hijacked"}) { affected_rows } }`,
      `mutation { insert_user_accounts_one(object: {id: "${victim}x", email: "x@example.test", name: "x", account_type: "band"}) { id } }`,
    ];
    for (const query of attacks) {
      const result = await graphql(query, bearer(current.band.token));
      const affected = (result.body.data?.update_profiles as { affected_rows: number } | undefined)?.affected_rows;
      expect(result.body.errors !== undefined || affected === 0).toBe(true);
    }
    const profile = await storeFor(current.promoter).getProfileById(victim);
    expect(profile?.description).toBe(edit);
  });

  it("rejects unauthorised operations", async () => {
    const userHeaders = bearer(current.band.token);
    for (const [query, headers] of [
      ["mutation { delete_user_accounts(where: {}) { affected_rows } }", userHeaders],
      ["mutation { insert_user_accounts_one(object: {id: \"x\", email: \"x@example.test\", name: \"x\", account_type: \"band\"}) { id } }", {}],
      ["query { user_accounts { id } }", { ...userHeaders, "x-hasura-role": "admin" }],
      ["query { user_accounts { id } }", { "x-hasura-admin-secret": "wrong" }],
    ] as const) {
      const result = await graphql(query, headers);
      expect(result.body.errors?.length).toBeGreaterThan(0);
      expect(result.body.data).toBeUndefined();
    }
  });
});

describe("live persistence", () => {
  it("keeps data after signing out and signing back in with fresh sessions", async () => {
    const again = await identities();
    for (const role of roles) {
      expect(again[role].userId).toBe(current[role].userId);
      expect(again[role].token === current[role].token).toBe(false);
      const profile = await storeFor(again[role]).getProfileById(again[role].userId);
      expect(profile).toMatchObject({ accountType: role, description: edit });
    }
  });

  it("serves the same data to concurrent separate sessions", async () => {
    const [first, second] = await Promise.all([identities(), identities()]);
    const [a, b] = await Promise.all([
      storeFor(first.venue).getProfileById(first.venue.userId),
      storeFor(second.venue).getProfileById(second.venue.userId),
    ]);
    expect(a).toEqual(b);
    expect(a?.description).toBe(edit);
  });
});
