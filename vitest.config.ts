import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    environment: "node",
    maxWorkers: 1,
    include: [
      "apps/**/src/**/*.test.ts",
      "packages/**/src/**/*.test.ts",
      "test/**/*.test.ts",
    ],
    restoreMocks: true,
  },
});
