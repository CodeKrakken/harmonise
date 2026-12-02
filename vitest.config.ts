import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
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
        "shared.types.ts",
      ],
      reporter: ["text", "html"],
    },
  },
});
