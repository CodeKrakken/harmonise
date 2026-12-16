import { defineConfig } from "vitest/config";

import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

import { refuseUnpreparedLiveTests } from "./backend/hasura/isolatedTestGuard";

try {
  const env = parseEnv(readFileSync("frontend/.env.test.local", "utf8"));
  if (!process.env.VITE_HASURA_GRAPHQL_ENDPOINT && env.VITE_HASURA_GRAPHQL_ENDPOINT) {
    process.env.VITE_HASURA_GRAPHQL_ENDPOINT = env.VITE_HASURA_GRAPHQL_ENDPOINT;
  }
} catch (error) {
  if (typeof error !== "object" || error === null || !("code" in error) || error.code !== "ENOENT") {
    throw error;
  }
}

refuseUnpreparedLiveTests();

export default defineConfig({
  test: {
    environment: "node",
    include: ["./backend/**/*.live.ts"],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
