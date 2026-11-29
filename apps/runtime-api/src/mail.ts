import nodemailer from "nodemailer";
import { config } from "./config.ts";
import { transaction } from "./db.ts";
const transport = nodemailer.createTransport({
  host: config.SMTP_HOST,
  port: config.SMTP_PORT,
  secure: config.SMTP_SECURE === "true",
  requireTLS: !config.local && config.SMTP_SECURE !== "true",
  ...(config.SMTP_USER
    ? { auth: { user: config.SMTP_USER, pass: config.SMTP_PASSWORD } }
    : {}),
  connectionTimeout: 5000,
  socketTimeout: 10000,
});
let busy = false;
export async function deliverMail() {
  if (busy) return;
  busy = true;
  try {
    await transaction({ mailWorker: true }, async (db) => {
      const rows = (
        await db.query(
          "SELECT id,recipient,subject,body FROM accounts.mail_outbox WHERE delivered_at IS NULL AND attempts<12 ORDER BY created_at LIMIT 5 FOR UPDATE SKIP LOCKED",
        )
      ).rows;
      for (const row of rows) {
        await db.query(
          "UPDATE accounts.mail_outbox SET attempts=attempts+1 WHERE id=$1",
          [row.id],
        );
        try {
          await transport.sendMail({
            from: config.MAIL_FROM,
            to: row.recipient,
            subject: row.subject,
            text: row.body,
            messageId: `<${row.id}@organon.local>`,
          });
          await db.query(
            "UPDATE accounts.mail_outbox SET delivered_at=now() WHERE id=$1",
            [row.id],
          );
        } catch {
          /* Persist retry count. Recipient and message contents are never logged. */
        }
      }
    });
  } finally {
    busy = false;
  }
}
