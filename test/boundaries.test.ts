import { it, expect } from "vitest";
import { readdir, readFile } from "node:fs/promises";
const privilegedImport =
  /from\s+["'](?:node:|@organon\/(?:mettle-api|runtime["']|judgement-soul(?!\/contracts["']))|@langchain\/)/;
async function files(root: URL): Promise<URL[]> {
  const result: URL[] = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = new URL(entry.name + (entry.isDirectory() ? "/" : ""), root);
    if (entry.isDirectory()) result.push(...(await files(path)));
    else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts"))
      result.push(path);
  }
  return result;
}
it("browser contracts and runtime client cannot import privileged or framework code", async () => {
  for (const name of [
    "account-contracts",
    "experience-contracts",
    "runtime-client",
  ])
    for (const file of await files(
      new URL(`../packages/${name}/src/`, import.meta.url),
    )) {
      const source = await readFile(file, "utf8");
      expect(source, file.pathname).not.toMatch(privilegedImport);
    }
});

it("allows only the Soul contracts subpath in browser dependencies", () => {
  expect(
    'export { soulDirectionSchema } from "@organon/judgement-soul/contracts";',
  ).not.toMatch(privilegedImport);
  for (const name of [
    "@organon/judgement-soul",
    "@organon/judgement-soul/intent",
    "@organon/judgement-soul/contracts/unsafe",
    "@organon/runtime",
    "@organon/mettle-api",
    "node:fs",
    "@langchain/langgraph",
  ])
    expect(`import { unsafe } from "${name}";`).toMatch(privilegedImport);
});
