// Live integration tests. Run only through `npm run test:live` against the
// verified test Hasura project, Neon database and Clerk Development instance.
import { beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

import type { AccountType } from "../../shared.types";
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
  it("requires the three established accounts and profiles without provisioning or editing", async () => {
    for (const role of roles) {
      const accountStore = storeFor(current[role]);
      const account = await accountStore.getAccountById(current[role].userId);
      expect(account?.id).toBe(current[role].userId);
      expect(account?.accountType).toBe(role);
      const profile = await storeFor(current[role]).getProfileById(current[role].userId);
      expect(profile?.accountType).toBe(role);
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
      const firstProfile = await storeFor(current[first]).getProfileById(current[first].userId);
      const secondProfile = await storeFor(current[second]).getProfileById(current[second].userId);
      if (!firstProfile || !secondProfile) throw new Error("Protected profile is missing.");
      await checkIsolatedAccountProfileIsolation("YES_ISOLATED_ONLY", config.endpoint, {
        firstId: current[first].userId,
        secondId: current[second].userId,
        firstToken: current[first].token,
        secondToken: current[second].token,
        firstProfileDescription: firstProfile.description,
        secondProfileDescription: secondProfile.description,
      });
    }
  });

  it("denies anonymous reservation reads and allows authenticated ones", async () => {
    await checkIsolatedPermissions("YES_ISOLATED_ONLY", config.endpoint, current.band.token);
  });

  it("rejects unauthorised operations", async () => {
    const userHeaders = bearer(current.band.token);
    for (const [query, headers] of [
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
      expect(profile).toMatchObject({ accountType: role });
    }
  });

  it("serves the same data to concurrent separate sessions", async () => {
    const [first, second] = await Promise.all([identities(), identities()]);
    const [a, b] = await Promise.all([
      storeFor(first.venue).getProfileById(first.venue.userId),
      storeFor(second.venue).getProfileById(second.venue.userId),
    ]);
    expect(a).toEqual(b);
  });
});
