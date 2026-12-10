import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Auth } from "../auth.ts";
import { transaction } from "../db.ts";
import { listSoulCapabilities } from "../soul/service.ts";
import { agentDefinition } from "./source.ts";

type OperationsDependencies = {
  authenticate(request: FastifyRequest): Promise<Auth>;
  serverProviders: readonly string[];
  personalProviders(owner: string): Promise<string[]>;
  soulEnabled: boolean;
};

export function registerLearningOperations(app: FastifyInstance, deps: OperationsDependencies) {
  app.get("/api/account/learning/operations", async (request) => {
    const auth = await deps.authenticate(request);
    const [personalProviders, usage] = await Promise.all([
      deps.personalProviders(auth.id),
      transaction({ actor: auth.id, reviewer: auth.reviewer }, async (db) => {
        const { rows } = await db.query<{
          app_id: string | null;
          provider: string | null;
          committed: string;
          estimated: string;
          reserved: string;
          completed_runs: number;
        }>(
          `SELECT r.app_id, r.provider,
                  COALESCE(sum(u.tokens) FILTER (WHERE u.status='committed'), 0)::bigint AS committed,
                  COALESCE(sum(u.tokens) FILTER (WHERE u.status='committed' AND u.estimated), 0)::bigint AS estimated,
                  COALESCE(sum(u.tokens) FILTER (WHERE u.status='reserved'), 0)::bigint AS reserved,
                  count(*) FILTER (WHERE u.status='committed')::int AS completed_runs
           FROM accounts.learning_usage u
           LEFT JOIN learning.runs r ON r.id=u.run_id AND r.owner_id=u.person_id
           WHERE u.person_id=$1
             AND u.created_at >= now()-interval '30 days'
             AND u.status IN ('committed', 'reserved')
           GROUP BY r.app_id, r.provider
           ORDER BY r.app_id NULLS LAST, r.provider NULLS LAST`,
          [auth.id],
        );
        return rows.map((row) => ({
          appId: row.app_id,
          provider: row.provider,
          committedTokens: Number(row.committed),
          estimatedTokens: Number(row.estimated),
          reservedTokens: Number(row.reserved),
          completedRuns: row.completed_runs,
        }));
      }),
    ]);

    return {
      schema: "organon.learning-operations/v1",
      companion: { id: agentDefinition.id, version: agentDefinition.version, maxTurns: agentDefinition.maxTurns },
      soul: { enabled: deps.soulEnabled, capabilities: listSoulCapabilities() },
      providers: { server: deps.serverProviders, personal: personalProviders },
      mcp: { exposed: false },
      usage,
    };
  });
}
