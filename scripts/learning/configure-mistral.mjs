import { readFile, lstat, open } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { constants } from "node:fs";
import "./prepare.mjs";

if (!process.stdin.isTTY || !process.stdout.isTTY)
  throw new Error("Run this setup in a private interactive terminal.");
const target = new URL(
  "../../infra/learning/secrets/.env.local",
  import.meta.url,
);
const info = await lstat(target);
if (!info.isFile() || info.isSymbolicLink())
  throw new Error("Configuration must be a regular file.");
let muted = false;
const output = new Writable({
  write(chunk, _encoding, done) {
    if (!muted) process.stdout.write(chunk);
    done();
  },
});
const prompt = createInterface({
  input: process.stdin,
  output,
  terminal: true,
});
try {
  const model = (
    await prompt.question("Mistral model ID available on the Europe endpoint: ")
  ).trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,199}$/.test(model))
    throw new Error("Enter a model ID.");
  process.stdout.write("Mistral API key (hidden): ");
  muted = true;
  const key = (await prompt.question("")).trim();
  muted = false;
  process.stdout.write("\n");
  if (!/^[a-zA-Z0-9_-]{8,1024}$/.test(key))
    throw new Error(
      "The key must contain only letters, numbers, underscores or hyphens.",
    );
  let content = await readFile(target, "utf8");
  for (const [name, value] of [
    ["LEARNING_MISTRAL_MODEL", model],
    ["LEARNING_MISTRAL_API_KEY", key],
  ]) {
    const line = `${name}=${value}`;
    const matcher = new RegExp(`^${name}=.*$`, "m");
    content = matcher.test(content)
      ? content.replace(matcher, () => line)
      : `${content.trimEnd()}\n${line}\n`;
  }
  const file = await open(target, constants.O_WRONLY | constants.O_NOFOLLOW);
  try {
    const actual = await file.stat();
    if (actual.ino !== info.ino || actual.dev !== info.dev)
      throw new Error("Configuration changed during setup; retry.");
    await file.chmod(0o600);
    await file.truncate(0);
    await file.writeFile(content);
  } finally {
    await file.close();
  }
  console.log(
    "Mistral Europe configuration saved privately. Restart the account API to enable the route. Live access has not been verified.",
  );
} finally {
  prompt.close();
}
