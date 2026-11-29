import { readFile } from "node:fs/promises";
import pg from "pg";
if (!process.env.MIGRATION_DATABASE_URL)
  throw new Error(
    "Set MIGRATION_DATABASE_URL before migrating personal provider credentials.",
  );
const client = new pg.Client({
  connectionString: process.env.MIGRATION_DATABASE_URL,
});
await client.connect();
try {
  await client.query(
    await readFile(new URL("./schema.sql", import.meta.url), "utf8"),
  );
  console.log("Personal provider database migrated.");
} finally {
  await client.end();
}
