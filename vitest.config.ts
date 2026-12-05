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
      "./shared.*.test.ts",
    ],
    coverage: {
      include: [
        "backend/**/*.ts",
        "frontend/**/*.tsx",
        "shared.*.ts",
      ],
      exclude: [
        "**/*.test.ts",
        "**/*.test.tsx",
        "frontend/e2e/**",
        "shared.types.ts",
      ],
      reporter: ["text", "html"],
    },
  },
});
