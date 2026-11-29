import { it, expect } from "vitest";
import { readdir, readFile } from "node:fs/promises";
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
      expect(source, file.pathname).not.toMatch(
        /from\s+["'](?:node:|@organon\/(?:mettle-api|runtime["']|judgement-soul)|@langchain\/)/,
      );
    }
});
