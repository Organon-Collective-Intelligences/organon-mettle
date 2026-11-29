import { randomUUID } from "node:crypto";
import type {
  PersonalProvider,
  PersonalProviderStatus,
} from "@organon/account-contracts";
import { personalProviders } from "@organon/account-contracts";
import { transaction, audit } from "../db.ts";
import { encryptProviderKey, decryptProviderKey } from "./crypto.ts";

export const providerCredentials = {
  async list(owner: string): Promise<PersonalProviderStatus[]> {
    return transaction({ actor: owner }, async (db) => {
      const rows = (
        await db.query(
          "SELECT provider,model,updated_at FROM accounts.ai_provider_credentials WHERE owner_id=$1",
          [owner],
        )
      ).rows;
      return personalProviders.map((provider) => {
        const row = rows.find((item) => item.provider === provider);
        return {
          provider,
          configured: Boolean(row),
          model: row?.model ?? null,
          updatedAt: row?.updated_at.toISOString() ?? null,
        };
      });
    });
  },
  async save(
    owner: string,
    provider: PersonalProvider,
    model: string,
    apiKey: string,
  ) {
    const encrypted = encryptProviderKey(owner, provider, apiKey);
    return transaction({ actor: owner }, async (db) => {
      const result = await db.query(
        "INSERT INTO accounts.ai_provider_credentials(id,owner_id,provider,model,secret_ciphertext) VALUES($1,$2,$3,$4,$5) ON CONFLICT(owner_id,provider) DO UPDATE SET model=excluded.model,secret_ciphertext=excluded.secret_ciphertext,updated_at=now() RETURNING id",
        [randomUUID(), owner, provider, model, encrypted],
      );
      await audit(db, owner, "ai-provider.saved", result.rows[0].id);
    });
  },
  async remove(owner: string, provider: PersonalProvider) {
    return transaction({ actor: owner }, async (db) => {
      const result = await db.query(
        "DELETE FROM accounts.ai_provider_credentials WHERE owner_id=$1 AND provider=$2 RETURNING id",
        [owner, provider],
      );
      if (result.rows[0])
        await audit(db, owner, "ai-provider.removed", result.rows[0].id);
    });
  },
  async getForUse(owner: string, provider: PersonalProvider) {
    return transaction({ actor: owner }, async (db) => {
      const row = (
        await db.query(
          "SELECT model,secret_ciphertext FROM accounts.ai_provider_credentials WHERE owner_id=$1 AND provider=$2",
          [owner, provider],
        )
      ).rows[0];
      if (!row) return null;
      return {
        model: row.model as string,
        apiKey: decryptProviderKey(owner, provider, row.secret_ciphertext),
      };
    });
  },
};
