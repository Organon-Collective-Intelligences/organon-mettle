import { readFile } from "node:fs/promises";
import pg from "pg";
const connectionString = process.env.MIGRATION_DATABASE_URL;
if (!connectionString)
  throw new Error("Set MIGRATION_DATABASE_URL before migrating accounts.");
const client = new pg.Client({ connectionString });
await client.connect();
try {
  await client.query(
    await readFile(new URL("./schema.sql", import.meta.url), "utf8"),
  );
  await client.query(
    await readFile(new URL("./learning/schema.sql", import.meta.url), "utf8"),
  );
  await client.query(
    await readFile(new URL("./providers/schema.sql", import.meta.url), "utf8"),
  );
  await client.query(
    await readFile(
      new URL("./connections/schema.sql", import.meta.url),
      "utf8",
    ),
  );
  await client.query(
    await readFile(new URL("./soul/schema.sql", import.meta.url), "utf8"),
  );
  await client.query(
    await readFile(new URL("./care-research/schema.sql", import.meta.url), "utf8"),
  );
  console.log("Account, learning, provider and care research databases migrated.");
} finally {
  await client.end();
}
