import { spawn } from "node:child_process";
const child = spawn(
  process.execPath,
  [
    "--env-file=infra/accounts/.env.local",
    "node_modules/vitest/vitest.mjs",
    "run",
    "apps/runtime-api/src/billing.integration.test.ts",
    "apps/runtime-api/src/learning/store.integration.test.ts",
    "apps/runtime-api/src/soul/store.integration.test.ts",
  ],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      LEARNING_DATABASE_TESTS: "1",
      ACCOUNT_DATABASE_TESTS: "1",
      SOUL_DATABASE_TESTS: "1",
    },
  },
);
child.on("error", () => {
  console.error("Could not start database tests.");
  process.exitCode = 1;
});
child.on("exit", (code) => {
  process.exitCode = code ?? 1;
});
