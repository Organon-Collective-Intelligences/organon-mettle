import { workspaceOrganisationKind } from "@organon/account-contracts";
import type { SubscriptionPlanCode } from "@organon/account-contracts";
import { audit } from "./db.ts";
import type { DB } from "./db.ts";

export async function rememberBillingChoice(
  db: DB,
  actor: string,
  plan: SubscriptionPlanCode,
  organisation: string | null = null,
) {
  await db.query(
    "INSERT INTO accounts.billing_choices(person_id,plan_code,organisation_id) VALUES($1,$2,$3) ON CONFLICT(person_id) DO UPDATE SET plan_code=excluded.plan_code,organisation_id=excluded.organisation_id",
    [actor, plan, organisation],
  );
  await audit(db, actor, "subscription.choice_saved", actor);
}

// A workspace choice records setup intent; it never creates membership or
// grants management of an organisation. Personal choices are mock plans only.
export async function applySignupChoice(
  db: DB,
  actor: string,
  plan: SubscriptionPlanCode,
) {
  await rememberBillingChoice(db, actor, plan);
  if (workspaceOrganisationKind(plan)) return;
  await db.query(
    `INSERT INTO accounts.plan_selections(person_id,plan_code,status,selected_by) VALUES($1,$2,$3,$1)
     ON CONFLICT(person_id) WHERE person_id IS NOT NULL DO UPDATE
     SET plan_code=excluded.plan_code,status=excluded.status,sponsor_org_id=NULL,selected_by=excluded.selected_by
     WHERE plan_selections.plan_code<>excluded.plan_code`,
    [
      actor,
      plan,
      plan === "care-worker-sponsored" ? "awaiting-sponsor" : "mock-selected",
    ],
  );
}
