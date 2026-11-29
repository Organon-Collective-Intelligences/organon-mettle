import pg from "pg";
import { config } from "./config.ts";
export const pool = new pg.Pool({
  connectionString: config.DATABASE_URL,
  max: 6,
  idleTimeoutMillis: 10000,
  statement_timeout: 10000,
});
export type DB = pg.PoolClient;
export interface Context {
  actor?: string;
  reviewer?: boolean;
  sessionHash?: string;
  loginHash?: string;
  loginSubject?: string;
  mailWorker?: boolean;
}
export async function transaction<T>(
  context: Context,
  work: (db: DB) => Promise<T>,
): Promise<T> {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    for (const [key, value] of Object.entries({
      actor: context.actor ?? "",
      reviewer: String(context.reviewer ?? false),
      session_hash: context.sessionHash ?? "",
      login_hash: context.loginHash ?? "",
      login_subject: context.loginSubject ?? "",
      mail_worker: String(context.mailWorker ?? false),
    }))
      await db.query("SELECT set_config($1,$2,true)", [`app.${key}`, value]);
    const result = await work(db);
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
  }
}
export function publicRows(rows: Record<string, unknown>[]) {
  return rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([key, value]) => [
        key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()),
        value,
      ]),
    ),
  );
}
export function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { statusCode: status });
}
export async function audit(
  db: DB,
  actor: string,
  action: string,
  target: string,
) {
  await db.query(
    "INSERT INTO accounts.audit_events(actor_id,action,target_id) VALUES($1,$2,$3)",
    [actor, action, target],
  );
}
