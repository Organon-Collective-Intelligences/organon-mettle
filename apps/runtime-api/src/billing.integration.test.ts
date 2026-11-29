// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";
import {
  signupPlanOptions,
  workspaceOrganisationKind,
} from "@organon/account-contracts";

describe.skipIf(process.env.ACCOUNT_DATABASE_TESTS !== "1")(
  "billing choice persistence and isolation",
  () => {
    const actor = randomUUID(),
      other = randomUUID(),
      organisation = randomUUID();
    let admin: pg.Pool;
    let pool: typeof import("./db.ts").pool;
    let transaction: typeof import("./db.ts").transaction;
    let applySignupChoice: typeof import("./billing.ts").applySignupChoice;
    let rememberBillingChoice: typeof import("./billing.ts").rememberBillingChoice;
    beforeAll(async () => {
      ({ pool, transaction } = await import("./db.ts"));
      ({ applySignupChoice, rememberBillingChoice } = await import(
        "./billing.ts"
      ));
      admin = new pg.Pool({
        connectionString: process.env.MIGRATION_DATABASE_URL,
      });
      await admin.query(
        "INSERT INTO accounts.people(id,issuer,subject,email,display_name) VALUES($1::uuid,'billing-test',$1::uuid::text,$3,'Synthetic learner'),($2::uuid,'billing-test',$2::uuid::text,$4,'Synthetic owner')",
        [actor, other, `${actor}@example.test`, `${other}@example.test`],
      );
      await admin.query(
        "INSERT INTO accounts.organisations(id,name,kind,creator_id) VALUES($1,'Synthetic billing home','care-home',$2)",
        [organisation, other],
      );
      await admin.query(
        "INSERT INTO accounts.memberships(organisation_id,person_id,role,arrangement) VALUES($1,$2,'owner','member'),($1,$3,'carer','employee')",
        [organisation, other, actor],
      );
    });
    beforeEach(async () => {
      await admin.query(
        "DELETE FROM accounts.plan_selections WHERE person_id=ANY($1::uuid[])",
        [[actor, other]],
      );
      await admin.query(
        "DELETE FROM accounts.billing_choices WHERE person_id=ANY($1::uuid[])",
        [[actor, other]],
      );
    });
    afterAll(async () => {
      if (admin) {
        await admin.query(
          "DELETE FROM accounts.plan_selections WHERE person_id=ANY($1::uuid[])",
          [[actor, other]],
        );
        await admin.query(
          "DELETE FROM accounts.audit_events WHERE actor_id=ANY($1::uuid[])",
          [[actor, other]],
        );
        await admin.query(
          "DELETE FROM accounts.memberships WHERE organisation_id=$1",
          [organisation],
        );
        await admin.query("DELETE FROM accounts.organisations WHERE id=$1", [
          organisation,
        ]);
        await admin.query(
          "DELETE FROM accounts.people WHERE id=ANY($1::uuid[])",
          [[actor, other]],
        );
        await admin.end();
      }
      if (pool) await pool.end();
    });
    for (const option of signupPlanOptions) {
      it(`persists ${option.code} with the correct billing scope`, async () => {
        await transaction({ actor }, async (db) => {
          await applySignupChoice(db, actor, option.code);
          expect(
            (
              await db.query(
                "SELECT plan_code,organisation_id FROM accounts.billing_choices WHERE person_id=$1",
                [actor],
              )
            ).rows,
          ).toEqual([{ plan_code: option.code, organisation_id: null }]);
          const plans = (
            await db.query(
              "SELECT plan_code,status FROM accounts.plan_selections WHERE person_id=$1",
              [actor],
            )
          ).rows;
          if (workspaceOrganisationKind(option.code)) {
            expect(plans).toEqual([]);
            expect(
              (
                await db.query("SELECT accounts.org_manager($1) AS manager", [
                  organisation,
                ])
              ).rows[0].manager,
            ).toBe(false);
          } else
            expect(plans).toEqual([
              {
                plan_code: option.code,
                status:
                  option.code === "care-worker-sponsored"
                    ? "awaiting-sponsor"
                    : "mock-selected",
              },
            ]);
        });
      });
    }
    it("does not remove assigned sponsorship when the same choice is repeated", async () => {
      await admin.query(
        "INSERT INTO accounts.plan_selections(person_id,sponsor_org_id,plan_code,status,selected_by) VALUES($1,$2,'care-worker-sponsored','mock-selected',$3)",
        [actor, organisation, other],
      );
      await transaction({ actor }, async (db) => {
        await applySignupChoice(db, actor, "care-worker-sponsored");
        expect(
          (
            await db.query(
              "SELECT sponsor_org_id,status,selected_by FROM accounts.plan_selections WHERE person_id=$1",
              [actor],
            )
          ).rows[0],
        ).toEqual({
          sponsor_org_id: organisation,
          status: "mock-selected",
          selected_by: other,
        });
      });
    });
    it("isolates choices between accounts and rejects linking an unmanaged organisation", async () => {
      await transaction({ actor: other }, (db) =>
        rememberBillingChoice(db, other, "care-home-workspace", organisation),
      );
      await transaction({ actor }, async (db) => {
        expect(
          (
            await db.query(
              "SELECT * FROM accounts.billing_choices WHERE person_id=$1",
              [other],
            )
          ).rows,
        ).toEqual([]);
        expect(
          (
            await db.query(
              "UPDATE accounts.billing_choices SET plan_code='independent-assessor',organisation_id=NULL WHERE person_id=$1",
              [other],
            )
          ).rowCount,
        ).toBe(0);
      });
      await expect(
        transaction({ actor }, (db) =>
          rememberBillingChoice(db, actor, "care-home-workspace", organisation),
        ),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        transaction({ actor }, (db) =>
          rememberBillingChoice(db, other, "care-worker-direct"),
        ),
      ).rejects.toMatchObject({ code: "42501" });
    });
  },
);
