import { defineConfig } from "vitest/config";

import { refuseUnpreparedLiveTests } from "./backend/hasura/isolatedTestGuard";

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
