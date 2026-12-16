import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

import type { AccountType } from "../../shared.types";
import { VERIFIED_TEST_HOST, isolatedEndpoint, refuseUnpreparedLiveTests } from "./isolatedTestGuard";

type LiveTestConfig = {
  endpoint: string;
  publishableKey: string;
  adminSecret: string;
  clerkSecretKey: string;
  emails: Record<AccountType, string>;
};

const CLERK_DEVELOPMENT_DOMAIN = "mighty-sparrow-6930.clerk.accounts.dev";
const TEST_ENV_FILE = fileURLToPath(new URL("../../frontend/.env.test.local", import.meta.url));

function required(env: Record<string, string | undefined>, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Live test configuration is missing ${name}.`);
  return value;
}

function readLiveTestConfig(env: Record<string, string | undefined>): LiveTestConfig {
  const endpoint = isolatedEndpoint(
    required(env, "HARMONISE_LIVE_CONFIRMATION"),
    required(env, "VITE_HASURA_GRAPHQL_ENDPOINT"),
  );
  if (new URL(endpoint).hostname !== VERIFIED_TEST_HOST) {
    throw new Error("Live tests require the verified remote test Hasura project.");
  }
  const publishableKey = required(env, "VITE_CLERK_PUBLISHABLE_KEY");
  const domain = publishableKey.startsWith("pk_test_")
    ? Buffer.from(publishableKey.slice("pk_test_".length), "base64").toString("utf8").replace(/\$$/, "")
    : "";
  if (domain !== CLERK_DEVELOPMENT_DOMAIN) {
    throw new Error("Live tests require the verified Clerk Development publishable key.");
  }
  const clerkSecretKey = required(env, "CLERK_SECRET_KEY");
  if (!clerkSecretKey.startsWith("sk_test_")) {
    throw new Error("Live tests require a Clerk Development secret key.");
  }
  const emails = {
    band: required(env, "HARMONISE_TEST_BAND_EMAIL"),
    promoter: required(env, "HARMONISE_TEST_PROMOTER_EMAIL"),
    venue: required(env, "HARMONISE_TEST_VENUE_EMAIL"),
  };
  if (new Set(Object.values(emails).map((email) => email.toLowerCase())).size !== 3) {
    throw new Error("Live tests require three distinct test account emails.");
  }
  return { endpoint, publishableKey, adminSecret: required(env, "HASURA_GRAPHQL_ADMIN_SECRET"), clerkSecretKey, emails };
}

function loadLiveTestConfig(readFile: (path: string) => string): LiveTestConfig {
  refuseUnpreparedLiveTests();
  return readLiveTestConfig(readLiveTestEnvironment(readFile));
}

function readLiveTestEnvironment(
  readFile: (path: string) => string,
): Record<string, string | undefined> {
  let contents: string;
  try {
    contents = readFile(TEST_ENV_FILE);
  } catch {
    throw new Error(`Live tests require ${TEST_ENV_FILE}.`);
  }
  return { ...parseEnv(contents), ...process.env };
}

export { loadLiveTestConfig, readLiveTestConfig, readLiveTestEnvironment };
export type { LiveTestConfig };
