// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  buildProvisionRequest,
  loadFixtureEnvironment,
  main,
  parseProvisionArgs,
  provisionFixtures,
  runFixtureProvisioningCli,
  validateFixtureLedger,
  validateProvisionTarget,
} from "./provisionFixtures";

const runId = "0123456789abcdef0123456789abcdef";

function ledger() {
  const combinations = [
    ["band", "fully_provisioned"],
    ["band", "account_only"],
    ["promoter", "fully_provisioned"],
    ["promoter", "account_only"],
    ["venue", "fully_provisioned"],
    ["venue", "account_only"],
  ] as const;
  return {
    run_id: runId,
    baseline_captured_at: new Date(Date.now() - 60_000).toISOString(),
    baseline_complete: true,
    webhooks_reviewed: true,
    clients_quiesced: true,
    approval_reference: "Offline test only",
    protected_users: [0, 1, 2].map((index) => ({
      clerk_id: `user_baseline${index}`,
      email: `baseline${index}@example.test`,
    })),
    fixtures: combinations.map(([accountType, state], index) => ({
      clerk_id: `user_fixture${index}`,
      email: `hm+clerk_test_${runId}_${accountType[0]}_${state === "fully_provisioned" ? "full" : "account"}@example.com`,
      account_type: accountType,
      state,
    })),
  };
}

function env(): NodeJS.ProcessEnv {
  const publishable = `pk_test_${Buffer.from("mighty-sparrow-6930.clerk.accounts.dev").toString("base64").replace(/=/g, "")}`;
  return {
    VITE_HASURA_GRAPHQL_ENDPOINT: "https://harmonise-test.hasura.app/v1/graphql",
    VITE_CLERK_PUBLISHABLE_KEY: publishable,
    CLERK_SECRET_KEY: "sk_test_secret",
  };
}

function testPublishableKey(): string {
  return env().VITE_CLERK_PUBLISHABLE_KEY as string;
}

const claimsKey = "https://hasura.io/jwt/claims";

function jwt(userId: string): string {
  return `h.${Buffer.from(JSON.stringify({
    sub: userId,
    [claimsKey]: {
      "x-hasura-user-id": userId,
      "x-hasura-default-role": "user",
      "x-hasura-allowed-roles": ["user"],
    },
  })).toString("base64url")}.s`;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

describe("disposable fixture provisioning", () => {
  it("validates the exact six combinations and run-specific emails", () => {
    expect(() => validateFixtureLedger(ledger())).not.toThrow();
    const invalid = ledger();
    invalid.fixtures[1].email = "wrong@example.com";
    expect(() => validateFixtureLedger(invalid)).toThrow(/run-specific email/);
  });

  it("rejects template ledgers, duplicates and protected-user overlap", () => {
    const incomplete = ledger();
    incomplete.baseline_complete = false;
    expect(() => validateFixtureLedger(incomplete)).toThrow(/approval|lifecycle/);

    const duplicate = ledger();
    duplicate.fixtures[1].clerk_id = duplicate.fixtures[0].clerk_id;
    expect(() => validateFixtureLedger(duplicate)).toThrow(/duplicate/);

    const overlap = ledger();
    overlap.protected_users[0].clerk_id = overlap.fixtures[0].clerk_id;
    expect(() => validateFixtureLedger(overlap)).toThrow(/overlap/);
  });

  it.each([
    [null, /ledger is invalid/i],
    [{ ...ledger(), run_id: "not-a-run-id" }, /invalid run ID/i],
    [{ ...ledger(), baseline_captured_at: null }, /no baseline capture time/i],
    [{ ...ledger(), baseline_captured_at: "invalid" }, /invalid baseline capture time/i],
    [{ ...ledger(), baseline_captured_at: "2999-01-01T00:00:00.000Z" }, /invalid baseline capture time/i],
    [{ ...ledger(), protected_users: [] }, /protected-user baseline is incomplete/i],
    [{ ...ledger(), protected_users: [{ clerk_id: "user_one", email: "one@example.test" }, null, {}] }, /protected-user baseline is incomplete/i],
    [{ ...ledger(), fixtures: [] }, /exactly six fixtures/i],
    [{ ...ledger(), fixtures: [null, ...ledger().fixtures.slice(1)] }, /invalid fixture/i],
    [{ ...ledger(), fixtures: [{ ...ledger().fixtures[0], clerk_id: "invalid" }, ...ledger().fixtures.slice(1)] }, /invalid fixture identity/i],
    [{ ...ledger(), fixtures: [{ ...ledger().fixtures[0], account_type: "unknown" }, ...ledger().fixtures.slice(1)] }, /invalid fixture identity/i],
    [{ ...ledger(), fixtures: [ledger().fixtures[0], ledger().fixtures[0], ...ledger().fixtures.slice(2)] }, /duplicate fixture combination/i],
  ])("rejects invalid fixture-ledger evidence %#", (value, message) => {
    expect(() => validateFixtureLedger(value)).toThrow(message);
  });

  it("builds exact account-only and role-profile mutations", () => {
    const value = ledger();
    validateFixtureLedger(value);
    const accountOnly = buildProvisionRequest(value, value.fixtures[1]);
    expect(accountOnly.operationName).toBe("CreateAccountOnlyFixture");
    expect(accountOnly.variables).toEqual({
      account: {
        account_type: "band",
        name: `Harmonise fixture ${runId} band account_only`,
        email: value.fixtures[1].email,
      },
    });

    const band = buildProvisionRequest(value, value.fixtures[0]);
    expect(band.operationName).toBe("ProvisionBandFixture");
    expect(band.variables.details).toEqual({
      website: "",
      social_links: [],
      media_links: [],
      technical_details: "",
    });
  });

  it("dry-run makes no external calls", async () => {
    let fetches = 0;
    let tokenCalls = 0;
    const result = await provisionFixtures({
      ledger: ledger(),
      execute: false,
      env: env(),
      fetcher: async () => {
        fetches++;
        return jsonResponse({});
      },
      tokenSourceFactory: () => ({
        mintActive: async () => {
          tokenCalls++;
          return { userId: "unused", token: "unused", revoke: async () => undefined };
        },
      }),
    });
    expect(result.execute).toBe(false);
    expect(result.fixtureCount).toBe(6);
    expect(fetches).toBe(0);
    expect(tokenCalls).toBe(0);
  });

  it("refuses production targets and production Clerk keys", async () => {
    await expect(provisionFixtures({
      ledger: ledger(),
      execute: false,
      env: { ...env(), VITE_HASURA_GRAPHQL_ENDPOINT: "https://production.hasura.app/v1/graphql" },
    })).rejects.toThrow(/isolated test project/);
    await expect(provisionFixtures({
      ledger: ledger(),
      execute: false,
      env: { ...env(), CLERK_SECRET_KEY: "sk_live_secret" },
    })).rejects.toThrow(/Clerk Development/);
  });

  it("rejects missing and wrong-instance Clerk publishable keys", () => {
    expect(() => validateProvisionTarget({ ...env(), VITE_CLERK_PUBLISHABLE_KEY: "" }))
      .toThrow("Fixture provisioning requires a Clerk Development publishable key.");
    const other = `pk_test_${Buffer.from("other.clerk.accounts.dev").toString("base64")}`;
    expect(() => validateProvisionTarget({ ...env(), VITE_CLERK_PUBLISHABLE_KEY: other }))
      .toThrow("Fixture provisioning target is not the Clerk Development instance.");
  });

  it.each([
    ["network failure", async () => { throw new Error("transport detail"); }, /request failed/],
    ["HTTP failure", async () => jsonResponse({}, 503), /failed \(503\)/],
    ["invalid JSON", async () => new Response("{"), /invalid fixture provisioning response/],
    ["missing data", async () => jsonResponse({ data: null }), /no fixture provisioning data/],
    ["missing profile", async (id: string) => jsonResponse({
      data: { insert_user_accounts_one: { id }, insert_profiles_one: null },
    }), /fixture profile ID/],
    ["missing detail", async (id: string) => jsonResponse({
      data: { insert_user_accounts_one: { id }, insert_profiles_one: { id }, insert_band_profiles_one: null },
    }), /fixture detail profile ID/],
  ])("rejects %s and revokes its session", async (_label, respond, message) => {
    const fixture = ledger().fixtures[0];
    let revoked = 0;
    await expect(provisionFixtures({
      ledger: ledger(),
      execute: true,
      env: env(),
      readFile: async () => "mutation FixtureOperation",
      fetcher: async () => respond(fixture.clerk_id),
      tokenSourceFactory: () => ({
        mintActive: async () => ({
          userId: fixture.clerk_id,
          token: jwt(fixture.clerk_id),
          revoke: async () => { revoked += 1; },
        }),
      }),
    })).rejects.toThrow(message);
    expect(revoked).toBe(1);
  });

  it("rejects a token source identity that does not match the fixture", async () => {
    const fixture = ledger().fixtures[0];
    let revoked = 0;
    await expect(provisionFixtures({
      ledger: ledger(),
      execute: true,
      env: env(),
      fetcher: async () => { throw new Error("unexpected request"); },
      tokenSourceFactory: () => ({
        mintActive: async () => ({
          userId: "user_wrong",
          token: jwt(fixture.clerk_id),
          revoke: async () => { revoked += 1; },
        }),
      }),
    })).rejects.toThrow("Clerk returned an identity that does not match the fixture ledger.");
    expect(revoked).toBe(1);
  });

  it("fails when revoking an otherwise successfully provisioned fixture session fails", async () => {
    const fixture = ledger().fixtures[0];
    await expect(provisionFixtures({
      ledger: ledger(),
      execute: true,
      env: env(),
      readFile: async () => "mutation FixtureOperation",
      fetcher: async () => jsonResponse({ data: {
        insert_user_accounts_one: { id: fixture.clerk_id },
        insert_profiles_one: { id: fixture.clerk_id },
        insert_band_profiles_one: { profile_id: fixture.clerk_id },
      } }),
      tokenSourceFactory: () => ({
        mintActive: async () => ({
          userId: fixture.clerk_id,
          token: jwt(fixture.clerk_id),
          revoke: async () => { throw new Error("sensitive revocation detail"); },
        }),
      }),
    })).rejects.toThrow("Clerk fixture session revocation failed.");
  });

  it("executes sequentially and verifies every returned ID", async () => {
    const value = ledger();
    const calls: { operationName: unknown; headers: Record<string, string> }[] = [];
    const fetcher: typeof fetch = async (input, init) => {
      if (String(input).startsWith("https://api.clerk.com")) {
        throw new Error("Unexpected direct Clerk call outside token source.");
      }
      const body = JSON.parse(String(init?.body));
      calls.push({
        operationName: body.operationName,
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
      });
      const fixture = value.fixtures[calls.length - 1];
      if (fixture.state === "account_only") {
        return jsonResponse({ data: { insert_user_accounts_one: { id: fixture.clerk_id } } });
      }
      const detailsKey = fixture.account_type === "band"
        ? "insert_band_profiles_one"
        : fixture.account_type === "promoter"
          ? "insert_promoter_profiles_one"
          : "insert_venue_profiles_one";
      return jsonResponse({
        data: {
          insert_user_accounts_one: { id: fixture.clerk_id },
          insert_profiles_one: { id: fixture.clerk_id },
          [detailsKey]: { profile_id: fixture.clerk_id },
        },
      });
    };
    const result = await provisionFixtures({
      ledger: value,
      execute: true,
      env: env(),
      fetcher,
      tokenSourceFactory: () => ({
        mintActive: async (email: string) => {
          const fixture = value.fixtures.find((candidate) => candidate.email === email);
          if (!fixture) throw new Error("Unknown fixture");
          return { userId: fixture.clerk_id, token: jwt(fixture.clerk_id), revoke: async () => undefined };
        },
      }),
      readFile: async () => "mutation FixtureOperation",
    });
    expect(result.execute).toBe(true);
    expect(calls).toHaveLength(6);
    expect(calls.every((call) => call.headers["x-hasura-role"] === "user")).toBe(true);
    expect(calls.every((call) => call.headers.authorization?.startsWith("Bearer h."))).toBe(true);
  });

  it("stops on the first GraphQL returned-ID mismatch", async () => {
    const value = ledger();
    let graphqlCalls = 0;
    await expect(provisionFixtures({
      ledger: value,
      execute: true,
      env: env(),
      fetcher: async () => {
        graphqlCalls++;
        return jsonResponse({
          data: { insert_user_accounts_one: { id: "user_wrong" } },
        });
      },
      tokenSourceFactory: () => ({
        mintActive: async (email: string) => {
          const fixture = value.fixtures.find((candidate) => candidate.email === email);
          if (!fixture) throw new Error("Unknown fixture");
          return { userId: fixture.clerk_id, token: jwt(fixture.clerk_id), revoke: async () => undefined };
        },
      }),
      readFile: async () => "mutation FixtureOperation",
    })).rejects.toThrow(/account ID/);
    expect(graphqlCalls).toBe(1);
  });

  it("keeps the Clerk session active through GraphQL and revokes it afterwards", async () => {
    const value = ledger();
    const fixture = value.fixtures[1];
    let active = false;
    let revoked = false;
    let activeDuringGraphql = false;
    let calls = 0;
    await provisionFixtures({
      ledger: value,
      execute: true,
      env: env(),
      fetcher: async () => {
        const current = value.fixtures[calls++];
        if (current.clerk_id === fixture.clerk_id) {
          activeDuringGraphql = active;
        }
        if (current.state === "account_only") {
          return jsonResponse({
            data: { insert_user_accounts_one: { id: current.clerk_id } },
          });
        }
        const detailsKey = current.account_type === "band"
          ? "insert_band_profiles_one"
          : current.account_type === "promoter"
            ? "insert_promoter_profiles_one"
            : "insert_venue_profiles_one";
        return jsonResponse({
          data: {
            insert_user_accounts_one: { id: current.clerk_id },
            insert_profiles_one: { id: current.clerk_id },
            [detailsKey]: { profile_id: current.clerk_id },
          },
        });
      },
      tokenSourceFactory: () => ({
        mintActive: async (email: string) => {
          const current = value.fixtures.find((candidate) => candidate.email === email);
          if (!current) throw new Error("Unknown fixture");
          if (current.clerk_id === fixture.clerk_id) active = true;
          return {
            userId: current.clerk_id,
            token: jwt(current.clerk_id),
            revoke: async () => {
              if (current.clerk_id === fixture.clerk_id) revoked = true;
              if (current.clerk_id === fixture.clerk_id) active = false;
            },
          };
        },
      }),
      readFile: async () => "mutation FixtureOperation",
    });
    expect(active).toBe(false);
    expect(activeDuringGraphql).toBe(true);
    expect(revoked).toBe(true);
  });

  it("revokes the Clerk session after a GraphQL failure", async () => {
    const value = ledger();
    const fixture = value.fixtures[1];
    let revoked = false;
    let calls = 0;
    await expect(provisionFixtures({
      ledger: value,
      execute: true,
      env: env(),
      fetcher: async () => {
        const current = value.fixtures[calls++];
        if (current.clerk_id === fixture.clerk_id) {
          return jsonResponse({ errors: [{ message: "GraphQL failed" }] });
        }
        if (current.state === "account_only") {
          return jsonResponse({
            data: { insert_user_accounts_one: { id: current.clerk_id } },
          });
        }
        const detailsKey = current.account_type === "band"
          ? "insert_band_profiles_one"
          : current.account_type === "promoter"
            ? "insert_promoter_profiles_one"
            : "insert_venue_profiles_one";
        return jsonResponse({
          data: {
            insert_user_accounts_one: { id: current.clerk_id },
            insert_profiles_one: { id: current.clerk_id },
            [detailsKey]: { profile_id: current.clerk_id },
          },
        });
      },
      tokenSourceFactory: () => ({
        mintActive: async (email: string) => {
          const current = value.fixtures.find((candidate) => candidate.email === email);
          if (!current) throw new Error("Unknown fixture");
          return {
            userId: current.clerk_id,
            token: jwt(current.clerk_id),
            revoke: async () => {
              if (current.clerk_id === fixture.clerk_id) revoked = true;
            },
          };
        },
      }),
      readFile: async () => "mutation FixtureOperation",
    })).rejects.toThrow(/GraphQL errors/);
    expect(revoked).toBe(true);
  });

  it("does not retry GraphQL errors or ambiguous HTTP responses", async () => {
    const value = ledger();
    let graphqlCalls = 0;
    await expect(provisionFixtures({
      ledger: value,
      execute: true,
      env: env(),
      fetcher: async () => {
        graphqlCalls++;
        return jsonResponse({ errors: [{ message: "Sensitive backend detail" }] });
      },
      tokenSourceFactory: () => ({
        mintActive: async (email: string) => {
          const fixture = value.fixtures.find((candidate) => candidate.email === email);
          if (!fixture) throw new Error("Unknown fixture");
          return { userId: fixture.clerk_id, token: jwt(fixture.clerk_id), revoke: async () => undefined };
        },
      }),
      readFile: async () => "mutation FixtureOperation",
    })).rejects.toThrow(/GraphQL errors/);
    expect(graphqlCalls).toBe(1);
  });

  it("refuses forged JWT subjects and claim sets", async () => {
    const value = ledger();
    for (const forged of [
      jwt("user_wrong"),
      `h.${Buffer.from(JSON.stringify({
        sub: value.fixtures[0].clerk_id,
        [claimsKey]: {
          "x-hasura-user-id": value.fixtures[0].clerk_id,
          "x-hasura-default-role": "admin",
          "x-hasura-allowed-roles": ["user"],
        },
      })).toString("base64url")}.s`,
    ]) {
      await expect(provisionFixtures({
        ledger: value,
        execute: true,
        env: env(),
        fetcher: async () => jsonResponse({}),
        tokenSourceFactory: () => ({
          mintActive: async () => ({
            userId: value.fixtures[0].clerk_id,
            token: forged,
            revoke: async () => undefined,
          }),
        }),
      })).rejects.toThrow(/subject|claims/);
    }
  });

  it("parses explicit execute and private ledger arguments", () => {
    expect(parseProvisionArgs([])).toEqual({
      execute: false,
      ledgerPath: undefined,
      help: false,
    });
    expect(parseProvisionArgs(["--execute", "--ledger", "/private/fixture-ledger.json"]))
      .toEqual({
        execute: true,
        ledgerPath: "/private/fixture-ledger.json",
        help: false,
      });
  });

  it("loads test environment files and applies shell-variable precedence", () => {
    const fileValues = {
      VITE_HASURA_GRAPHQL_ENDPOINT: "https://harmonise-test.hasura.app/v1/graphql",
      VITE_CLERK_PUBLISHABLE_KEY: testPublishableKey(),
      CLERK_SECRET_KEY: "sk_test_from_file",
    };
    const resolved = loadFixtureEnvironment(
      { ...env(), CLERK_SECRET_KEY: "sk_test_from_shell" },
      { loadEnv: (mode, envDir, prefix) => {
        expect(mode).toBe("test");
        expect(envDir).toMatch(/frontend\/$/);
        expect(prefix).toBe("");
        return fileValues;
      } },
    );
    expect(resolved.VITE_HASURA_GRAPHQL_ENDPOINT).toBe(fileValues.VITE_HASURA_GRAPHQL_ENDPOINT);
    expect(resolved.VITE_CLERK_PUBLISHABLE_KEY).toBe(fileValues.VITE_CLERK_PUBLISHABLE_KEY);
    expect(resolved.CLERK_SECRET_KEY).toBe("sk_test_from_shell");
  });

  it("allows an explicitly empty shell variable to block a file value", () => {
    const resolved = loadFixtureEnvironment(
      { CLERK_SECRET_KEY: "" },
      { loadEnv: () => ({ CLERK_SECRET_KEY: "sk_test_from_file" }) },
    );
    expect(resolved.CLERK_SECRET_KEY).toBe("");
  });

  it("reports missing environment variables and rejects the wrong target", async () => {
    const missing = loadFixtureEnvironment(
      {},
      { loadEnv: () => ({}) },
    );
    await expect(provisionFixtures({
      ledger: ledger(),
      execute: false,
      env: missing,
    })).rejects.toThrow(/target is invalid|publishable|secret/i);

    const wrong = loadFixtureEnvironment(
      {
        VITE_HASURA_GRAPHQL_ENDPOINT: "https://dominant-tahr-12.hasura.app/v1/graphql",
        VITE_CLERK_PUBLISHABLE_KEY: testPublishableKey(),
        CLERK_SECRET_KEY: "sk_test_secret",
      },
      { loadEnv: () => ({}) },
    );
    await expect(provisionFixtures({
      ledger: ledger(),
      execute: false,
      env: wrong,
    })).rejects.toThrow(/isolated test project|target is not/i);
  });

  it("CLI dry-run reads only the local ledger and makes no external calls", async () => {
    const logs: string[] = [];
    const result = await runFixtureProvisioningCli(
      env(),
      ["--ledger", "/private/fixture-ledger.json"],
      {
        readFile: async (path) => {
          expect(path).toBe("/private/fixture-ledger.json");
          return JSON.stringify(ledger());
        },
        fetcher: async () => {
          throw new Error("dry-run must not fetch");
        },
      },
      { log: (message) => logs.push(String(message)), error: (message) => logs.push(String(message)) },
    );
    expect(result).toBe(0);
    expect(logs.join(" ")).toMatch(/Dry run only/);
  });

  it("uses one loaded test environment for both CLI dry-run and execute", async () => {
    const value = ledger();
    let loadCalls = 0;
    let graphqlCalls = 0;
    const loader = {
      loadEnv: (mode: string, envDir: string, prefix: string) => {
        loadCalls++;
        expect(mode).toBe("test");
        expect(envDir).toMatch(/frontend\/$/);
        expect(prefix).toBe("");
        return {
          VITE_HASURA_GRAPHQL_ENDPOINT: "https://harmonise-test.hasura.app/v1/graphql",
          VITE_CLERK_PUBLISHABLE_KEY: testPublishableKey(),
          CLERK_SECRET_KEY: "sk_test_from_file",
        };
      },
    };

    const reader = async (path: string) =>
      path === "/private/fixture-ledger.json"
        ? JSON.stringify(value)
        : "mutation FixtureOperation";
    const dryLogs: string[] = [];
    const dryResult = await runFixtureProvisioningCli(
      {},
      ["--ledger", "/private/fixture-ledger.json"],
      { ...loader, readFile: reader, fetcher: async () => {
        throw new Error("dry-run must not fetch");
      } },
      { log: (message) => dryLogs.push(String(message)), error: (message) => dryLogs.push(String(message)) },
    );
    expect(dryResult).toBe(0);
    expect(dryLogs.join(" ")).toMatch(/Dry run only/);

    const executeLogs: string[] = [];
    const executeResult = await runFixtureProvisioningCli(
      {},
      ["--execute", "--ledger", "/private/fixture-ledger.json"],
      {
        ...loader,
        readFile: reader,
        fetcher: async (_input, init) => {
          graphqlCalls++;
          const body = JSON.parse(String(init?.body));
          const fixture = value.fixtures.find((candidate) =>
            candidate.email === body.variables.account.email,
          );
          if (!fixture) throw new Error("Unknown fixture");
          if (fixture.state === "account_only") {
            return jsonResponse({
              data: { insert_user_accounts_one: { id: fixture.clerk_id } },
            });
          }
          const detailsKey = fixture.account_type === "band"
            ? "insert_band_profiles_one"
            : fixture.account_type === "promoter"
              ? "insert_promoter_profiles_one"
              : "insert_venue_profiles_one";
          return jsonResponse({
            data: {
              insert_user_accounts_one: { id: fixture.clerk_id },
              insert_profiles_one: { id: fixture.clerk_id },
              [detailsKey]: { profile_id: fixture.clerk_id },
            },
          });
        },
        tokenSourceFactory: () => ({
          mintActive: async (email: string) => {
            const fixture = value.fixtures.find((candidate) => candidate.email === email);
            if (!fixture) throw new Error("Unknown fixture");
            return {
              userId: fixture.clerk_id,
              token: jwt(fixture.clerk_id),
              revoke: async () => undefined,
            };
          },
        }),
      },
      { log: (message) => executeLogs.push(String(message)), error: (message) => executeLogs.push(String(message)) },
    );
    expect(executeResult).toBe(0);
    expect(loadCalls).toBe(2);
    expect(graphqlCalls).toBeGreaterThan(0);
  });

  it("provides a mocked direct CLI entry point with dry-run as the default", async () => {
    const logs: string[] = [];
    const result = await main(
      ["--ledger", "/private/fixture-ledger.json"],
      env(),
      {
        readFile: async () => JSON.stringify(ledger()),
        fetcher: async () => {
          throw new Error("direct CLI dry-run must not fetch");
        },
      },
      { log: (message) => logs.push(String(message)), error: (message) => logs.push(String(message)) },
    );
    expect(result).toBe(0);
    expect(logs.join(" ")).toMatch(/Dry run only/);
  });

  it("CLI refuses execute if the ledger or target is incomplete", async () => {
    const result = await runFixtureProvisioningCli(
      { ...env(), VITE_HASURA_GRAPHQL_ENDPOINT: "https://production.hasura.app/v1/graphql" },
      ["--execute", "--ledger", "/private/fixture-ledger.json"],
      {
        readFile: async () => JSON.stringify(ledger()),
        fetcher: async () => {
          throw new Error("must not fetch");
        },
      },
      { log: () => undefined, error: () => undefined },
    );
    expect(result).toBe(1);
  });
});
