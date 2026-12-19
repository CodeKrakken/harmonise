import { readFileSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

import { loadLiveTestConfig } from "./backend/hasura/liveTestConfig";
import { refuseUnpreparedLiveTests } from "./backend/hasura/isolatedTestGuard";

refuseUnpreparedLiveTests();

const live = loadLiveTestConfig((path) => readFileSync(path, "utf8"));

export default defineConfig({
  testDir: "./frontend/e2e-live",
  workers: 1,
  timeout: 120_000,
  use: {
    ...devices["Desktop Chrome"],
    baseURL: "http://127.0.0.1:4174",
  },
  webServer: {
    command: "npm run dev -- --mode live --host 127.0.0.1 --port 4174",
    url: "http://127.0.0.1:4174",
    reuseExistingServer: false,
    env: {
      VITE_CLERK_PUBLISHABLE_KEY: live.publishableKey,
      VITE_HASURA_GRAPHQL_ENDPOINT: live.endpoint,
      VITE_DEMO_MODE: "false",
      VITE_SHARED_PROFILE_EDIT_PREVIEW: "true",
    },
  },
});
