import { createHash, randomUUID } from "node:crypto";
import { transaction, audit } from "../db.ts";
import {
  decryptProviderKey,
  encryptProviderKey,
} from "../providers/crypto.ts";

export type CalendarProvider = "google" | "microsoft";
export type ServiceResource = "calendar" | "email";
export interface CalendarAccount {
  id: string;
  provider: CalendarProvider;
  resource: ServiceResource;
  accountEmail: string;
  displayName: string;
  scopes: string[];
  updatedAt: string;
}
export interface StoredCalendarTokens {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_at: number;
  scope: string;
}
export interface MeetingProposal {
  id: string;
  provider: CalendarProvider;
  title: string;
  startAt: string;
  endAt: string;
  timeZone: string;
  attendees: string[];
  message: string;
  status: string;
  expiresAt: string;
  meetingUrl?: string;
}
export interface EmailProposal {
  id: string;
  provider: CalendarProvider;
  recipients: string[];
  subject: string;
  body: string;
  status: string;
  expiresAt: string;
  providerMessageId?: string;
}
const credentialContext = (provider: CalendarProvider, resource: ServiceResource) =>
  `service-connection:${provider}:${resource}:v1`;
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
function publicConnection(row: Record<string, unknown>): CalendarAccount {
  return {
    id: row.id as string,
    provider: row.provider as CalendarProvider,
    resource: row.resource as ServiceResource,
    accountEmail: row.account_email as string,
    displayName: row.display_name as string,
    scopes: row.scopes as string[],
    updatedAt: (row.updated_at as Date).toISOString(),
  };
}
export const connectionStore = {
  async recordToolEvent(
    context: {
      actorId: string;
      applicationId: string;
      agentId: string;
      agentVersion: string;
      runId: string;
    },
    capability: string,
    outcome: "succeeded" | "failed",
    provider?: CalendarProvider,
    resource?: ServiceResource,
  ) {
    await transaction({ actor: context.actorId }, async (db) => {
      await db.query(
        `INSERT INTO accounts.service_connection_events(owner_id,connection_id,application_id,agent_id,agent_version,run_id,capability,outcome)
         VALUES($1,(SELECT id FROM accounts.service_connections WHERE owner_id=$1 AND provider=$8 AND resource=$9),$2,$3,$4,$5,$6,$7)`,
        [
          context.actorId,
          context.applicationId,
          context.agentId,
          context.agentVersion,
          context.runId,
          capability,
          outcome,
          provider ?? null,
          resource ?? null,
        ],
      );
    });
  },
  async list(owner: string): Promise<CalendarAccount[]> {
    return transaction({ actor: owner }, async (db) => {
      const rows = (
        await db.query(
          "SELECT id,provider,resource,account_email,display_name,scopes,updated_at FROM accounts.service_connections WHERE owner_id=$1 ORDER BY provider,resource",
          [owner],
        )
      ).rows;
      return rows.map(publicConnection);
    });
  },
  async get(owner: string, provider: CalendarProvider, resource: ServiceResource) {
    return transaction({ actor: owner }, async (db) => {
      const row = (
        await db.query(
          "SELECT id,provider,resource,account_email,display_name,scopes,tokens_ciphertext,access_expires_at,updated_at FROM accounts.service_connections WHERE owner_id=$1 AND provider=$2 AND resource=$3",
          [owner, provider, resource],
        )
      ).rows[0];
      if (!row) return null;
      let tokens: StoredCalendarTokens;
      try {
        tokens = JSON.parse(
          decryptProviderKey(
            owner,
            credentialContext(provider, resource),
            row.tokens_ciphertext,
          ),
        ) as StoredCalendarTokens;
      } catch {
        throw new Error("Stored calendar connection could not be decrypted.");
      }
      return {
        account: publicConnection(row),
        tokens,
      };
    });
  },
  async save(
    owner: string,
    provider: CalendarProvider,
    resource: ServiceResource,
    profile: { subject: string; email: string; displayName: string },
    scopes: string[],
    tokens: StoredCalendarTokens,
  ) {
    const ciphertext = encryptProviderKey(
      owner,
      credentialContext(provider, resource),
      JSON.stringify(tokens),
    );
    await transaction({ actor: owner }, async (db) => {
      const row = (
        await db.query(
          `INSERT INTO accounts.service_connections(id,owner_id,provider,resource,provider_subject,account_email,display_name,scopes,tokens_ciphertext,access_expires_at)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,to_timestamp($10/1000.0))
           ON CONFLICT(owner_id,provider,resource) DO UPDATE SET provider_subject=excluded.provider_subject,account_email=excluded.account_email,display_name=excluded.display_name,scopes=excluded.scopes,tokens_ciphertext=excluded.tokens_ciphertext,access_expires_at=excluded.access_expires_at,updated_at=now()
           RETURNING id`,
          [
            randomUUID(),
            owner,
            provider,
            resource,
            profile.subject,
            profile.email.toLowerCase(),
            profile.displayName,
            scopes,
            ciphertext,
            tokens.expires_at,
          ],
        )
      ).rows[0];
      await audit(db, owner, "service-connection.saved", row.id);
    });
  },
  async disconnect(owner: string, provider: CalendarProvider, resource: ServiceResource) {
    await transaction({ actor: owner }, async (db) => {
      const row = (
        await db.query(
          "DELETE FROM accounts.service_connections WHERE owner_id=$1 AND provider=$2 AND resource=$3 RETURNING id",
          [owner, provider, resource],
        )
      ).rows[0];
      if (row) await audit(db, owner, "service-connection.removed", row.id);
    });
  },
  async updateTokens(
    owner: string,
    provider: CalendarProvider,
    resource: ServiceResource,
    tokens: StoredCalendarTokens,
  ) {
    const ciphertext = encryptProviderKey(
      owner,
      credentialContext(provider, resource),
      JSON.stringify(tokens),
    );
    await transaction({ actor: owner }, async (db) => {
      await db.query(
        "UPDATE accounts.service_connections SET tokens_ciphertext=$4,access_expires_at=to_timestamp($5/1000.0),updated_at=now() WHERE owner_id=$1 AND provider=$2 AND resource=$3",
        [owner, provider, resource, ciphertext, tokens.expires_at],
      );
    });
  },
  async saveAttempt(input: {
    stateHash: string;
    owner: string;
    sessionHash: string;
    provider: CalendarProvider;
    resource: ServiceResource;
    origin: string;
    verifier: string;
  }) {
    const encryptedVerifier = encryptProviderKey(
      input.owner,
      `service-oauth:${input.provider}:${input.resource}:v1`,
      input.verifier,
    );
    await transaction(
      { actor: input.owner, loginHash: input.stateHash },
      async (db) => {
        await db.query(
          "INSERT INTO accounts.connection_oauth_attempts(id_hash,owner_id,session_hash,provider,resource,origin,verifier) VALUES($1,$2,$3,$4,$5,$6,$7)",
          [
            input.stateHash,
            input.owner,
            input.sessionHash,
            input.provider,
            input.resource,
            input.origin,
            encryptedVerifier,
          ],
        );
      },
    );
  },
  async consumeAttempt(input: {
    stateHash: string;
    owner: string;
    sessionHash: string;
  }) {
    const row = await transaction(
      { actor: input.owner, loginHash: input.stateHash },
      async (db) =>
        (
          await db.query(
            "DELETE FROM accounts.connection_oauth_attempts WHERE id_hash=$1 AND owner_id=$2 AND session_hash=$3 AND expires_at>now() RETURNING provider,resource,origin,verifier",
            [input.stateHash, input.owner, input.sessionHash],
          )
        ).rows[0] ?? null,
    );
    if (!row) return null;
    return {
      ...row,
      verifier: decryptProviderKey(
        input.owner,
        `service-oauth:${row.provider as CalendarProvider}:${row.resource as ServiceResource}:v1`,
        row.verifier as string,
      ),
    };
  },
  async createProposal(
    owner: string,
    provider: CalendarProvider,
    input: Omit<MeetingProposal, "id" | "status" | "expiresAt" | "provider">,
  ): Promise<MeetingProposal> {
    const id = randomUUID();
    const payload = { ...input };
    const payloadHash = digest(canonical(payload));
    return transaction({ actor: owner }, async (db) => {
      const connection = (
        await db.query(
          "SELECT id FROM accounts.service_connections WHERE owner_id=$1 AND provider=$2 AND resource='calendar'",
          [owner, provider],
        )
      ).rows[0];
      if (!connection) throw new Error("Calendar connection is unavailable.");
      const row = (
        await db.query(
          `INSERT INTO accounts.calendar_meeting_proposals(id,owner_id,provider,payload,payload_hash)
           VALUES($1,$2,$3,$4::jsonb,$5)
           RETURNING id,provider,payload,status,expires_at`,
          [id, owner, provider, JSON.stringify(payload), payloadHash],
        )
      ).rows[0];
      await audit(db, owner, "calendar-meeting.proposed", id);
      return toProposal(row);
    });
  },
  async getProposal(owner: string, id: string) {
    return transaction({ actor: owner }, async (db) => {
      const row = (
        await db.query(
          "SELECT id,provider,payload,status,expires_at,meeting_url FROM accounts.calendar_meeting_proposals WHERE id=$1 AND owner_id=$2",
          [id, owner],
        )
      ).rows[0];
      return row ? toProposal(row) : null;
    });
  },
  async beginProposal(owner: string, id: string) {
    return transaction({ actor: owner }, async (db) => {
      const row = (
        await db.query(
          `UPDATE accounts.calendar_meeting_proposals SET status='executing'
           WHERE id=$1 AND owner_id=$2 AND status='pending' AND expires_at>now()
           RETURNING id,provider,payload,payload_hash`,
          [id, owner],
        )
      ).rows[0];
      if (!row) return null;
      const payload = row.payload as Omit<
        MeetingProposal,
        "id" | "status" | "expiresAt" | "provider"
      >;
      if (digest(canonical(payload)) !== row.payload_hash) {
        await db.query(
          "UPDATE accounts.calendar_meeting_proposals SET status='failed' WHERE id=$1",
          [id],
        );
        return null;
      }
      await audit(db, owner, "calendar-meeting.approved", id);
      return { id: row.id as string, provider: row.provider as CalendarProvider, payload };
    });
  },
  async cancelProposal(owner: string, id: string) {
    return transaction({ actor: owner }, async (db) => {
      const row = (
        await db.query(
          "UPDATE accounts.calendar_meeting_proposals SET status='cancelled' WHERE id=$1 AND owner_id=$2 AND status='pending' RETURNING id",
          [id, owner],
        )
      ).rows[0];
      if (row) await audit(db, owner, "calendar-meeting.cancelled", id);
      return Boolean(row);
    });
  },
  async finishProposal(
    owner: string,
    id: string,
    result: { eventId: string; meetingUrl: string | null } | null,
  ) {
    await transaction({ actor: owner }, async (db) => {
      await db.query(
        `UPDATE accounts.calendar_meeting_proposals
         SET status=$3,provider_event_id=$4,meeting_url=$5,completed_at=CASE WHEN $3='completed' THEN now() ELSE NULL END
         WHERE id=$1 AND owner_id=$2 AND status='executing'`,
        [
          id,
          owner,
          result ? "completed" : "failed",
          result?.eventId ?? null,
          result?.meetingUrl ?? null,
        ],
      );
      await audit(
        db,
        owner,
        result ? "calendar-meeting.created" : "calendar-meeting.failed",
        id,
      );
    });
  },
  async createEmailProposal(
    owner: string,
    provider: CalendarProvider,
    input: { recipients: string[]; subject: string; body: string },
  ): Promise<EmailProposal> {
    const id = randomUUID();
    const payload = {
      recipients: [...new Set(input.recipients.map((email) => email.toLowerCase()))],
      subject: input.subject,
      body: input.body,
    };
    const payloadHash = digest(canonical(payload));
    return transaction({ actor: owner }, async (db) => {
      const connection = (
        await db.query(
          "SELECT id FROM accounts.service_connections WHERE owner_id=$1 AND provider=$2 AND resource='email'",
          [owner, provider],
        )
      ).rows[0];
      if (!connection) throw new Error("Email connection is unavailable.");
      const row = (
        await db.query(
          `INSERT INTO accounts.email_send_proposals(id,owner_id,provider,payload,payload_hash)
           VALUES($1,$2,$3,$4::jsonb,$5)
           RETURNING id,provider,payload,status,expires_at`,
          [id, owner, provider, JSON.stringify(payload), payloadHash],
        )
      ).rows[0];
      await audit(db, owner, "email-send.proposed", id);
      return toEmailProposal(row);
    });
  },
  async getEmailProposal(owner: string, id: string) {
    return transaction({ actor: owner }, async (db) => {
      const row = (
        await db.query(
          "SELECT id,provider,payload,status,expires_at,provider_message_id FROM accounts.email_send_proposals WHERE id=$1 AND owner_id=$2",
          [id, owner],
        )
      ).rows[0];
      return row ? toEmailProposal(row) : null;
    });
  },
  async beginEmailProposal(owner: string, id: string) {
    return transaction({ actor: owner }, async (db) => {
      const row = (
        await db.query(
          `UPDATE accounts.email_send_proposals SET status='executing'
           WHERE id=$1 AND owner_id=$2 AND status='pending' AND expires_at>now()
           RETURNING id,provider,payload,payload_hash`,
          [id, owner],
        )
      ).rows[0];
      if (!row) return null;
      const payload = row.payload as {
        recipients: string[];
        subject: string;
        body: string;
      };
      if (digest(canonical(payload)) !== row.payload_hash) {
        await db.query(
          "UPDATE accounts.email_send_proposals SET status='failed' WHERE id=$1",
          [id],
        );
        return null;
      }
      await audit(db, owner, "email-send.approved", id);
      return { id: row.id as string, provider: row.provider as CalendarProvider, ...payload };
    });
  },
  async cancelEmailProposal(owner: string, id: string) {
    return transaction({ actor: owner }, async (db) => {
      const row = (
        await db.query(
          "UPDATE accounts.email_send_proposals SET status='cancelled' WHERE id=$1 AND owner_id=$2 AND status='pending' RETURNING id",
          [id, owner],
        )
      ).rows[0];
      if (row) await audit(db, owner, "email-send.cancelled", id);
      return Boolean(row);
    });
  },
  async finishEmailProposal(
    owner: string,
    id: string,
    providerMessageId: string | null,
  ) {
    await transaction({ actor: owner }, async (db) => {
      await db.query(
        `UPDATE accounts.email_send_proposals
         SET status=$3,provider_message_id=$4,completed_at=CASE WHEN $3='completed' THEN now() ELSE NULL END
         WHERE id=$1 AND owner_id=$2 AND status='executing'`,
        [id, owner, providerMessageId ? "completed" : "failed", providerMessageId],
      );
      await audit(
        db,
        owner,
        providerMessageId ? "email-send.sent" : "email-send.failed",
        id,
      );
    });
  },
};

function toProposal(row: Record<string, unknown>): MeetingProposal {
  const payload = row.payload as Omit<
    MeetingProposal,
    "id" | "status" | "expiresAt" | "provider"
  >;
  return {
    id: row.id as string,
    provider: row.provider as CalendarProvider,
    ...payload,
    status: row.status as string,
    expiresAt: (row.expires_at as Date).toISOString(),
    ...(typeof row.meeting_url === "string"
      ? { meetingUrl: row.meeting_url }
      : {}),
  };
}
function toEmailProposal(row: Record<string, unknown>): EmailProposal {
  const payload = row.payload as Pick<EmailProposal, "recipients" | "subject" | "body">;
  return {
    id: row.id as string,
    provider: row.provider as CalendarProvider,
    ...payload,
    status: row.status as string,
    expiresAt: (row.expires_at as Date).toISOString(),
    ...(typeof row.provider_message_id === "string"
      ? { providerMessageId: row.provider_message_id }
      : {}),
  };
}
