import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    maxWorkers: 2,
    testTimeout: 15_000,
    setupFiles: ["./frontend/testSetup.ts"],
    include: [
      "./backend/**/*.test.ts",
      "./frontend/**/*.test.ts",
      "./frontend/**/*.test.tsx",
      "./native/**/*.test.ts",
      "./native/**/*.test.tsx",
      "./shared.*.test.ts",
    ],
    coverage: {
      include: [
        "backend/**/*.ts",
        "frontend/**/*.ts",
        "frontend/**/*.tsx",
        "native/**/*.ts",
        "native/**/*.tsx",
        "shared.*.ts",
      ],
      exclude: [
        "**/*.test.ts",
        "**/*.test.tsx",
        "**/*.live.ts",
        "frontend/e2e/**",
        "frontend/e2e-live/**",
        "frontend/testSetup.ts",
        "shared.types.ts",
      ],
      reporter: ["text", "html", "json"],
    },
  },
});
