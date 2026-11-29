import { mkdir, writeFile, lstat, chmod } from "node:fs/promises";
const directory = new URL("../../infra/learning/", import.meta.url);
const target = new URL(".env.local", directory);
await mkdir(directory, { recursive: true });
try {
  await writeFile(
    target,
    `# Server-only learning provider configuration. Never commit this file.
LEARNING_MISTRAL_MODEL=
LEARNING_MISTRAL_API_KEY=
LEARNING_OPENAI_MODEL=
LEARNING_OPENAI_API_KEY=
LEARNING_PRIVATE_BASE_URL=
LEARNING_PRIVATE_MODEL=
LEARNING_PRIVATE_API_KEY=
LEARNING_PRIVATE_REGION=eu
`,
    { flag: "wx", mode: 0o600 },
  );
} catch (error) {
  if (error.code !== "EEXIST") throw error;
}
const info = await lstat(target);
if (!info.isFile() || info.isSymbolicLink())
  throw new Error(
    "Learning configuration must be a regular file, not a symlink.",
  );
await chmod(target, 0o600);
const secretsDirectory = new URL("secrets/", directory);
await mkdir(secretsDirectory, { recursive: true, mode: 0o700 });
const secretsInfo = await lstat(secretsDirectory);
if (!secretsInfo.isDirectory() || secretsInfo.isSymbolicLink())
  throw new Error(
    "Learning secrets must use a regular directory, not a symlink.",
  );
await chmod(secretsDirectory, 0o700);
const secretsTarget = new URL(".env.local", secretsDirectory);
try {
  await writeFile(
    secretsTarget,
    "# Private provider credentials. Never commit or share this file.\n",
    {
      flag: "wx",
      mode: 0o600,
    },
  );
} catch (error) {
  if (error.code !== "EEXIST") throw error;
}
const secretsFile = await lstat(secretsTarget);
if (!secretsFile.isFile() || secretsFile.isSymbolicLink())
  throw new Error(
    "Learning credentials must use a regular file, not a symlink.",
  );
await chmod(secretsTarget, 0o600);
console.log("Private learning configuration ready: infra/learning/.env.local");
console.log("Private credential folder ready: infra/learning/secrets/");
