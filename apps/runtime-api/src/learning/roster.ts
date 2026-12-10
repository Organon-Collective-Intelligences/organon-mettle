import { subscriptionPlanCatalog } from "@organon/account-contracts";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Auth } from "../auth.ts";
import { transaction } from "../db.ts";

type PlanCode = keyof typeof subscriptionPlanCatalog;
type Member = {
  id: string;
  name: string;
  role: string;
  arrangement: string;
  sponsored: boolean;
  runs: number;
  tokens: number;
  estimated: boolean;
};
type Workspace = {
  id: string;
  name: string;
  kind: string;
  plan_code: PlanCode | null;
  members: Member[];
};
type Network = { id: string; name: string; members: Array<{ id: string; name: string; role: string }> };

export async function readLearningRoster(auth: Auth) {
  return transaction({ actor: auth.id }, async (db) => {
    const { rows: [registration] } = await db.query<{
      name: string; plan_code: PlanCode | null; plan_status: string | null;
    }>(
      `SELECT p.display_name AS name, s.plan_code, s.status AS plan_status
       FROM accounts.people p
       LEFT JOIN accounts.plan_selections s ON s.person_id=p.id
       WHERE p.id=$1`,
      [auth.id],
    );
    const { rows: workspaces } = await db.query<Workspace>(
      `WITH managed AS (
         SELECT id, name, kind FROM accounts.organisations
         WHERE accounts.org_manager(id)
       ), recent AS (
         SELECT u.organisation_id, u.person_id, count(*)::int AS runs,
                sum(u.tokens) AS tokens, bool_or(u.estimated) AS estimated
         FROM accounts.learning_usage u JOIN managed o ON o.id=u.organisation_id
         WHERE u.status='committed' AND u.created_at >= now()-interval '30 days'
         GROUP BY u.organisation_id, u.person_id
       )
       SELECT o.id, o.name, o.kind, s.plan_code,
              jsonb_agg(jsonb_build_object(
                'id', p.id, 'name', p.display_name, 'role', m.role, 'arrangement', m.arrangement,
                'sponsored', sponsor.id IS NOT NULL, 'runs', COALESCE(u.runs,0),
                'tokens', COALESCE(u.tokens,0), 'estimated', COALESCE(u.estimated,false)
              ) ORDER BY p.display_name, p.id) AS members
       FROM managed o
       JOIN accounts.memberships m ON m.organisation_id=o.id
       JOIN accounts.people p ON p.id=m.person_id
       LEFT JOIN accounts.plan_selections s ON s.organisation_id=o.id
       LEFT JOIN accounts.plan_selections sponsor
         ON sponsor.person_id=p.id AND sponsor.sponsor_org_id=o.id
         AND sponsor.plan_code='care-worker-sponsored' AND sponsor.status='mock-selected'
       LEFT JOIN recent u ON u.organisation_id=o.id AND u.person_id=p.id
       GROUP BY o.id, o.name, o.kind, s.plan_code
       ORDER BY o.name, o.id`,
    );
    const { rows: networks } = await db.query<Network>(
      `SELECT n.id, n.name, jsonb_agg(jsonb_build_object(
                'id', p.id, 'name', p.display_name,
                'role', CASE WHEN p.id=n.owner_id THEN 'owner' ELSE 'member' END
              ) ORDER BY p.display_name, p.id) AS members
       FROM accounts.networks n
       JOIN accounts.network_members m ON m.network_id=n.id
       JOIN accounts.people p ON p.id=m.person_id
       WHERE accounts.network_member(n.id)
       GROUP BY n.id, n.name
       ORDER BY n.name, n.id`,
    );
    const { rows: assessmentLinks } = await db.query<{
      id: string; name: string; kind: string; workspace: string | null;
    }>(
      `SELECT r.id, p.display_name AS name, r.kind, o.name AS workspace
       FROM accounts.relationships r
       JOIN accounts.people p ON p.id=CASE WHEN r.initiator_id=$1 THEN r.recipient_id ELSE r.initiator_id END
       LEFT JOIN accounts.organisations o ON o.id=r.organisation_id
       WHERE (r.initiator_id=$1 OR r.recipient_id=$1) AND r.status='active'
         AND r.kind IN ('internal-assessor','external-assessor')
       ORDER BY p.display_name, r.id`,
      [auth.id],
    );

    return {
      registration: registration ? {
        name: registration.name,
        planName: registration.plan_code ? subscriptionPlanCatalog[registration.plan_code].name : null,
        awaitingSponsor: registration.plan_status === "awaiting-sponsor",
      } : null,
      workspaces: workspaces.map(({ plan_code, ...workspace }) => ({
        ...workspace,
        plan: plan_code ? {
          name: subscriptionPlanCatalog[plan_code].name,
          includedSeats: subscriptionPlanCatalog[plan_code].includedSeats,
        } : null,
      })),
      networks,
      assessmentLinks,
    };
  });
}

export function registerLearningRoster(app: FastifyInstance, authenticate: (request: FastifyRequest) => Promise<Auth>) {
  app.get("/api/account/learning/roster", async (request) =>
    readLearningRoster(await authenticate(request)),
  );
}
