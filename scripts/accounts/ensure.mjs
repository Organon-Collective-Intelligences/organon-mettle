// Prepare and start the complete loopback development stack before the apps.
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { setTimeout } from "node:timers/promises";

const root = fileURLToPath(new URL("../../", import.meta.url));
const envPath = new URL("../../infra/accounts/.env.local", import.meta.url);
const loopback = (url) => ["127.0.0.1", "localhost", "organon.localhost"].includes(url.hostname);
function requireLocal(env) {
  if (
    env.ACCOUNT_LOCAL_DEVELOPMENT !== "true" ||
    !loopback(new URL(env.OIDC_ISSUER)) ||
    !env.APP_ORIGINS?.split(",").every((origin) => loopback(new URL(origin)))
  )
    throw new Error(
      "Automatic account startup is only for loopback development.",
    );
}
function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: "inherit" });
    child.once("error", () =>
      reject(
        new Error(`Could not start ${command}. Check that it is installed.`),
      ),
    );
    child.once("exit", (status) => {
      if (status === 0) resolve();
      else
        reject(
          new Error(
            `${command} failed. Account services were not started; check Docker and the output above.`,
          ),
        );
    });
  });
}

try {
  // Validate existing configuration before preparing files or starting Docker.
  try {
    requireLocal(parseEnv(await readFile(envPath, "utf8")));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  await run(process.execPath, ["scripts/accounts/prepare.mjs"]);
  const env = parseEnv(await readFile(envPath, "utf8"));
  requireLocal(env);
  await run("docker", [
    "compose",
    "--env-file",
    "infra/accounts/.env.local",
    "-f",
    "infra/accounts/compose.yml",
    "up",
    "-d",
  ]);
  console.log("Waiting for the local identity service…");
  const deadline = Date.now() + 120_000;
  let ready = false;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(
        `${env.OIDC_ISSUER}/.well-known/openid-configuration`,
        {
          signal: AbortSignal.timeout(3000),
          redirect: "error",
        },
      );
      if (response.ok && (await response.json()).issuer === env.OIDC_ISSUER) {
        ready = true;
        break;
      }
    } catch {
      // Discovery is not available until Keycloak has finished importing.
    }
    await setTimeout(1000);
  }
  if (!ready)
    throw new Error(
      "Local identity service did not become ready. Check Docker Compose Keycloak logs and retry pnpm accounts:ensure.",
    );
  await run(process.execPath, ["scripts/accounts/configure.mjs"]);
  await run("pnpm", ["accounts:migrate"]);
  console.log(
    "Local account services are ready. Existing accounts and authenticators are preserved.",
  );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
