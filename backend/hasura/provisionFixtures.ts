// @vitest-environment node
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { loadEnv } from "vite";

import { createClerkTokenSource } from "./clerkTokens.ts";

const CLERK_DEVELOPMENT_DOMAIN = "mighty-sparrow-6930.clerk.accounts.dev";
const CLAIMS_KEY = "https://hasura.io/jwt/claims";

type AccountType = "band" | "promoter" | "venue";
type FixtureState = "fully_provisioned" | "account_only";

type ProtectedFixtureUser = {
  clerk_id: string;
  email: string;
};

type FixtureIdentity = {
  clerk_id: string;
  email: string;
  account_type: AccountType;
  state: FixtureState;
};

type FixtureLedger = {
  run_id: string;
  baseline_captured_at: string;
  baseline_complete: boolean;
  webhooks_reviewed: boolean;
  clients_quiesced: boolean;
  approval_reference: string;
  protected_users: ProtectedFixtureUser[];
  fixtures: FixtureIdentity[];
};

type TokenSource = {
  mintActive(email: string): Promise<{
    userId: string;
    token: string;
    revoke: () => Promise<void>;
  }>;
};

type ProvisionDependencies = {
  fetcher?: typeof fetch;
  tokenSourceFactory?: (secretKey: string, fetcher: typeof fetch) => TokenSource;
  readFile?: (path: string) => Promise<string>;
  loadEnv?: (mode: string, envDir: string, prefix: string) => Record<string, string>;
};

type ProvisionOptions = {
  ledger: unknown;
  execute: boolean;
  env: NodeJS.ProcessEnv;
  fetcher?: typeof fetch;
  tokenSourceFactory?: (secretKey: string, fetcher: typeof fetch) => TokenSource;
  readFile?: (path: string) => Promise<string>;
};

type ProvisionResult = {
  execute: boolean;
  fixtureCount: number;
  plannedOperations: string[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validEmail(value: unknown): value is string {
  return typeof value === "string" &&
    /^[^\s@]+@[^\s@]+$/.test(value);
}

function exactFixtureEmail(
  ledger: FixtureLedger,
  fixture: FixtureIdentity,
): string {
  const shortType = fixture.account_type[0];
  const shortState = fixture.state === "fully_provisioned" ? "full" : "account";
  return `hm+clerk_test_${ledger.run_id}_${shortType}_${shortState}@example.com`;
}

function displayName(ledger: FixtureLedger, fixture: FixtureIdentity): string {
  return `Harmonise fixture ${ledger.run_id} ${fixture.account_type} ${fixture.state}`;
}

function validateFixtureLedger(
  value: unknown,
  now = new Date(),
): asserts value is FixtureLedger {
  if (!isRecord(value)) {
    throw new Error("Fixture ledger is invalid.");
  }
  const ledger = value;
  if (typeof ledger.run_id !== "string" ||
    !/^[0-9a-f]{32}$/.test(ledger.run_id)) {
    throw new Error("Fixture ledger has an invalid run ID.");
  }
  if (typeof ledger.baseline_captured_at !== "string") {
    throw new Error("Fixture ledger has no baseline capture time.");
  }
  const baseline = new Date(ledger.baseline_captured_at);
  if (Number.isNaN(baseline.getTime()) || baseline.getTime() > now.getTime()) {
    throw new Error("Fixture ledger has an invalid baseline capture time.");
  }
  if (ledger.baseline_complete !== true ||
    ledger.webhooks_reviewed !== true ||
    ledger.clients_quiesced !== true ||
    typeof ledger.approval_reference !== "string" ||
    ledger.approval_reference.trim() === "") {
    throw new Error("Fixture ledger has incomplete approval or lifecycle checks.");
  }
  if (!Array.isArray(ledger.protected_users) ||
    ledger.protected_users.length < 3 ||
    !ledger.protected_users.every((user) =>
      isRecord(user) &&
      typeof user.clerk_id === "string" &&
      /^user_[A-Za-z0-9]+$/.test(user.clerk_id) &&
      validEmail(user.email),
    )) {
    throw new Error("Fixture ledger protected-user baseline is incomplete.");
  }
  if (!Array.isArray(ledger.fixtures) || ledger.fixtures.length !== 6) {
    throw new Error("Fixture ledger must contain exactly six fixtures.");
  }

  const typed = ledger as unknown as FixtureLedger;
  const seen = new Set<string>();
  const seenIds = new Set<string>();
  const seenEmails = new Set<string>();
  for (const fixture of typed.fixtures) {
    if (!isRecord(fixture)) {
      throw new Error("Fixture ledger contains an invalid fixture.");
    }
    if (typeof fixture.clerk_id !== "string" ||
      !/^user_[A-Za-z0-9]+$/.test(fixture.clerk_id) ||
      typeof fixture.email !== "string" ||
      (fixture.account_type !== "band" &&
        fixture.account_type !== "promoter" &&
        fixture.account_type !== "venue") ||
      (fixture.state !== "fully_provisioned" &&
        fixture.state !== "account_only")) {
      throw new Error("Fixture ledger contains an invalid fixture identity.");
    }
    if (fixture.email !== exactFixtureEmail(typed, fixture as FixtureIdentity)) {
      throw new Error("Fixture ledger contains a non-run-specific email.");
    }
    const combination = `${fixture.account_type}/${fixture.state}`;
    if (seen.has(combination)) {
      throw new Error("Fixture ledger contains a duplicate fixture combination.");
    }
    seen.add(combination);
    if (seenIds.has(fixture.clerk_id) || seenEmails.has(fixture.email.toLowerCase())) {
      throw new Error("Fixture ledger contains duplicate IDs or emails.");
    }
    seenIds.add(fixture.clerk_id);
    seenEmails.add(fixture.email.toLowerCase());
  }

  const combinations = new Set(
    typed.fixtures.map((fixture) => `${fixture.account_type}/${fixture.state}`),
  );
  const required = [
    "band/fully_provisioned", "band/account_only",
    "promoter/fully_provisioned", "promoter/account_only",
    "venue/fully_provisioned", "venue/account_only",
  ];
  if (required.some((combination) => !combinations.has(combination))) {
    throw new Error("Fixture ledger is missing a required account type/state combination.");
  }

  for (const fixture of typed.fixtures) {
    const overlaps = typed.protected_users.some((protectedUser) =>
      protectedUser.clerk_id === fixture.clerk_id ||
      protectedUser.email.toLowerCase() === fixture.email.toLowerCase(),
    );
    if (overlaps) {
      throw new Error("Fixture ledger overlaps protected users.");
    }
  }
}

function validateProvisionTarget(
  env: NodeJS.ProcessEnv,
): { endpoint: string; clerkSecretKey: string; publishableKey: string } {
  const endpoint = env.VITE_HASURA_GRAPHQL_ENDPOINT?.trim();
  const publishableKey = env.VITE_CLERK_PUBLISHABLE_KEY?.trim();
  const clerkSecretKey = env.CLERK_SECRET_KEY?.trim();
  let endpointUrl: URL;
  try {
    endpointUrl = new URL(endpoint ?? "");
  } catch {
    throw new Error("Fixture provisioning target is invalid.");
  }
  if (endpointUrl.protocol !== "https:" ||
    endpointUrl.hostname !== "harmonise-test.hasura.app" ||
    endpointUrl.pathname !== "/v1/graphql" ||
    endpointUrl.username || endpointUrl.password ||
    endpointUrl.port || endpointUrl.search || endpointUrl.hash) {
    throw new Error("Fixture provisioning target is not the isolated test project.");
  }
  if (!publishableKey?.startsWith("pk_test_")) {
    throw new Error("Fixture provisioning requires a Clerk Development publishable key.");
  }
  let domain = "";
  try {
    domain = Buffer.from(
      publishableKey.slice("pk_test_".length),
      "base64",
    ).toString("utf8").replace(/\$$/, "");
  } catch {
    throw new Error("Fixture provisioning publishable key is invalid.");
  }
  if (domain !== CLERK_DEVELOPMENT_DOMAIN) {
    throw new Error("Fixture provisioning target is not the Clerk Development instance.");
  }
  if (!clerkSecretKey?.startsWith("sk_test_")) {
    throw new Error("Fixture provisioning requires a Clerk Development secret key.");
  }
  return { endpoint: endpointUrl.href, clerkSecretKey, publishableKey };
}

const FRONTEND_ENV_DIR = fileURLToPath(new URL("../../frontend/", import.meta.url));

function loadFixtureEnvironment(
  shellEnv: NodeJS.ProcessEnv,
  dependencies: ProvisionDependencies = {},
): NodeJS.ProcessEnv {
  const loader = dependencies.loadEnv ??
    ((mode: string, envDir: string, prefix: string) =>
      loadEnv(mode, envDir, prefix));
  const loaded = loader("test", FRONTEND_ENV_DIR, "");
  const resolved: NodeJS.ProcessEnv = { ...loaded };

  for (const name of [
    "VITE_HASURA_GRAPHQL_ENDPOINT",
    "VITE_CLERK_PUBLISHABLE_KEY",
    "CLERK_SECRET_KEY",
  ]) {
    if (Object.prototype.hasOwnProperty.call(shellEnv, name)) {
      resolved[name] = shellEnv[name];
    }
  }
  return resolved;
}

function jwtPayload(token: string): Record<string, unknown> {
  try {
    const segment = token.split(".")[1];
    if (!segment) throw new Error();
    const payload: unknown = JSON.parse(
      Buffer.from(segment, "base64url").toString("utf8"),
    );
    if (!isRecord(payload)) throw new Error();
    return payload;
  } catch {
    throw new Error("Clerk token did not contain valid claims.");
  }
}

function validateFixtureToken(token: string, fixture: FixtureIdentity): void {
  const payload = jwtPayload(token);
  if (payload.sub !== fixture.clerk_id) {
    throw new Error("Clerk token subject does not match the fixture identity.");
  }
  const claims = payload[CLAIMS_KEY];
  if (!isRecord(claims) ||
    claims["x-hasura-user-id"] !== fixture.clerk_id ||
    claims["x-hasura-default-role"] !== "user" ||
    !Array.isArray(claims["x-hasura-allowed-roles"]) ||
    claims["x-hasura-allowed-roles"].length !== 1 ||
    claims["x-hasura-allowed-roles"][0] !== "user") {
    throw new Error("Clerk token did not contain the claims Hasura expects.");
  }
}

function fixtureOperation(fixture: FixtureIdentity):
  "ProvisionBandFixture" | "ProvisionPromoterFixture" |
  "ProvisionVenueFixture" | "CreateAccountOnlyFixture" {
  if (fixture.state === "account_only") return "CreateAccountOnlyFixture";
  if (fixture.account_type === "band") return "ProvisionBandFixture";
  if (fixture.account_type === "promoter") return "ProvisionPromoterFixture";
  return "ProvisionVenueFixture";
}

function fixtureDetails(fixture: FixtureIdentity): Record<string, unknown> {
  if (fixture.account_type === "band") {
    return { website: "", social_links: [], media_links: [], technical_details: "" };
  }
  if (fixture.account_type === "promoter") {
    return { event_history: [], typical_event_sizes: "" };
  }
  return { capacity: 0, address: "", facilities: [] };
}

function buildProvisionRequest(
  ledger: FixtureLedger,
  fixture: FixtureIdentity,
): { operationName: string; variables: Record<string, unknown> } {
  const name = displayName(ledger, fixture);
  const account = {
    account_type: fixture.account_type,
    name,
    email: fixture.email,
  };
  if (fixture.state === "account_only") {
    return {
      operationName: "CreateAccountOnlyFixture",
      variables: { account },
    };
  }
  return {
    operationName: fixtureOperation(fixture),
    variables: {
      account,
      profile: {
        account_type: fixture.account_type,
        name,
        contact_email: fixture.email,
      },
      details: fixtureDetails(fixture),
    },
  };
}

async function provisionFixtures(
  options: ProvisionOptions,
): Promise<ProvisionResult> {
  validateFixtureLedger(options.ledger);
  const ledger = options.ledger as FixtureLedger;
  const target = validateProvisionTarget(options.env);
  const plannedOperations = ledger.fixtures.map((fixture) =>
    fixtureOperation(fixture),
  );
  if (!options.execute) {
    return { execute: false, fixtureCount: ledger.fixtures.length, plannedOperations };
  }

  const fetcher = options.fetcher ?? globalThis.fetch;
  const tokenSourceFactory = options.tokenSourceFactory ??
    ((secretKey: string, fetchImpl: typeof globalThis.fetch) =>
      createClerkTokenSource(secretKey, fetchImpl));

  for (const fixture of ledger.fixtures) {
    const tokenSource = tokenSourceFactory(target.clerkSecretKey, fetcher);
    let identity: { userId: string; token: string };
    let activeSession: { revoke: () => Promise<void> } | undefined;
    let failure: Error | undefined;
    try {
      const active = await tokenSource.mintActive(fixture.email);
      identity = { userId: active.userId, token: active.token };
      activeSession = active;
      validateFixtureToken(identity.token, fixture);
      if (identity.userId !== fixture.clerk_id) {
        throw new Error("Clerk returned an identity that does not match the fixture ledger.");
      }

      const request = buildProvisionRequest(ledger, fixture);
      let response: Response;
      try {
        response = await fetcher(target.endpoint, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${identity.token}`,
            "x-hasura-role": "user",
          },
          body: JSON.stringify({
            operationName: request.operationName,
            query: await (options.readFile ??
              ((path: string) => readFile(path, "utf8")))(
                "docs/test-fixtures/provision.graphql",
              ),
            variables: request.variables,
          }),
          redirect: "error",
          signal: AbortSignal.timeout(15_000),
        });
      } catch {
        throw new Error("Hasura fixture provisioning request failed.");
      }
      if (!response.ok) {
        throw new Error(`Hasura fixture provisioning failed (${response.status}).`);
      }

      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        throw new Error("Hasura returned an invalid fixture provisioning response.");
      }
      if (!isRecord(payload) ||
        (Array.isArray(payload.errors) && payload.errors.length > 0)) {
        throw new Error("Hasura fixture provisioning returned GraphQL errors.");
      }
      if (!isRecord(payload.data)) {
        throw new Error("Hasura returned no fixture provisioning data.");
      }
      const data = payload.data;
      const account = data.insert_user_accounts_one;
      if (!isRecord(account) || account.id !== fixture.clerk_id) {
        throw new Error("Hasura did not verify the fixture account ID.");
      }
      if (fixture.state === "fully_provisioned") {
        const profile = data.insert_profiles_one;
        if (!isRecord(profile) || profile.id !== fixture.clerk_id) {
          throw new Error("Hasura did not verify the fixture profile ID.");
        }
        const details = data[
          fixture.account_type === "band"
            ? "insert_band_profiles_one"
            : fixture.account_type === "promoter"
              ? "insert_promoter_profiles_one"
              : "insert_venue_profiles_one"
        ];
        if (!isRecord(details) || details.profile_id !== fixture.clerk_id) {
          throw new Error("Hasura did not verify the fixture detail profile ID.");
        }
      }
    } catch (error) {
      failure = error instanceof Error
        ? error
        : new Error("Fixture provisioning failed.");
    } finally {
      if (activeSession) {
        try {
          await activeSession.revoke();
        } catch {
          if (!failure) {
            failure = new Error("Clerk fixture session revocation failed.");
          }
        }
      }
    }
    if (failure) throw failure;
  }
  return { execute: true, fixtureCount: ledger.fixtures.length, plannedOperations };
}

function parseProvisionArgs(args: readonly string[]): {
  execute: boolean;
  ledgerPath: string | undefined;
  help: boolean;
} {
  const parsed = parseArgs({
    args: [...args],
    options: {
      execute: { type: "boolean", default: false },
      ledger: { type: "string" },
      help: { type: "boolean", default: false },
    },
    allowPositionals: false,
  });
  return {
    execute: parsed.values.execute ?? false,
    ledgerPath: parsed.values.ledger,
    help: parsed.values.help ?? false,
  };
}

async function runFixtureProvisioningCli(
  env: NodeJS.ProcessEnv,
  args: readonly string[],
  deps: ProvisionDependencies = {},
  output: Pick<Console, "log" | "error"> = console,
): Promise<number> {
  try {
    const options = parseProvisionArgs(args);
    if (options.help) {
      output.log("Usage: provisionFixtures --ledger /private/ledger.json [--execute]");
      return 0;
    }
    const ledgerPath = options.ledgerPath ?? env.HARMONISE_FIXTURE_LEDGER_PATH;
    if (!ledgerPath) {
      throw new Error("A private fixture ledger path is required.");
    }
    const reader = deps.readFile ??
      ((path: string) => readFile(path, "utf8"));
    let ledger: unknown;
    try {
      ledger = JSON.parse(await reader(ledgerPath));
    } catch {
      throw new Error("Fixture ledger could not be read safely.");
    }
    validateFixtureLedger(ledger);
    const resolvedEnv = loadFixtureEnvironment(env, deps);
    const result = await provisionFixtures({
      ledger,
      execute: options.execute,
      env: resolvedEnv,
      fetcher: deps.fetcher,
      tokenSourceFactory: deps.tokenSourceFactory,
      readFile: deps.readFile,
    });
    if (result.execute) {
      output.log(`Provisioned ${result.fixtureCount} disposable fixtures.`);
    } else {
      output.log("Dry run only; no Clerk or Hasura calls were made.");
    }
    return 0;
  } catch (error) {
    if (error instanceof Error &&
      /ledger|target|Clerk token|fixture/i.test(error.message)) {
      output.error(error.message);
    } else {
      output.error("Fixture provisioning failed. No automatic retry was attempted.");
    }
    return 1;
  }
}

async function main(
  args: readonly string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
  deps: ProvisionDependencies = {},
  output: Pick<Console, "log" | "error"> = console,
): Promise<number> {
  return runFixtureProvisioningCli(env, args, deps, output);
}

const entryPath = process.argv[1];
if (entryPath &&
  pathToFileURL(resolve(entryPath)).href === import.meta.url) {
  process.exitCode = await main();
}

export {
  buildProvisionRequest,
  fixtureOperation,
  loadFixtureEnvironment,
  main,
  parseProvisionArgs,
  provisionFixtures,
  runFixtureProvisioningCli,
  validateFixtureLedger,
  validateProvisionTarget,
};

export type {
  FixtureIdentity,
  FixtureLedger,
  ProvisionDependencies,
  ProvisionOptions,
  ProvisionResult,
  TokenSource,
};
