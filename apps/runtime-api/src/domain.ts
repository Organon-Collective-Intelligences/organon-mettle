import { z } from "zod";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  uuid,
  createOrganisationSchema,
  createNetworkSchema,
  inviteSchema,
  verificationRequestSchema,
  verificationDecisionSchema,
  invitationDecisionSchema,
  grantSchema,
  selectSubscriptionPlanSchema,
  sponsorLearnerSchema,
  subscriptionPlanCatalog,
  billingChoiceSchema,
} from "@organon/account-contracts";
import { authenticate, requireAuth, requireCsrf } from "./auth.ts";
import type { Auth } from "./auth.ts";
import { transaction, publicRows, fail, audit } from "./db.ts";
import type { DB } from "./db.ts";
import { config } from "./config.ts";
import { applySignupChoice, rememberBillingChoice } from "./billing.ts";
async function verified(db: DB, person: string) {
  if (
    !(await db.query("SELECT accounts.require_identity($1) AS ok", [person]))
      .rows[0].ok
  )
    fail(403, "An approved identity check is required for this action.");
}
async function manager(db: DB, organisation: string) {
  if (
    !(await db.query("SELECT accounts.org_manager($1) AS ok", [organisation]))
      .rows[0].ok
  )
    fail(
      403,
      "Only an owner or administrator of this organisation can do that.",
    );
}
async function networkOwner(db: DB, network: string) {
  if (
    !(await db.query("SELECT accounts.network_owner($1) AS ok", [network]))
      .rows[0].ok
  )
    fail(403, "Only the network owner can do that.");
}
const idOf = (request: FastifyRequest) =>
  uuid.parse((request.params as { id: string }).id);
export function registerDomain(app: FastifyInstance) {
  const mutate = async (
    request: FastifyRequest,
    work: (db: DB, auth: Auth) => Promise<unknown>,
  ) => {
    const auth = requireAuth(await authenticate(request));
    requireCsrf(request, auth);
    return transaction({ actor: auth.id, reviewer: auth.reviewer }, (db) =>
      work(db, auth),
    );
  };
  app.get("/api/account/overview", async (request) => {
    const auth = requireAuth(await authenticate(request));
    return transaction(
      { actor: auth.id, reviewer: auth.reviewer },
      async (db) => {
        const rows = async (sql: string, values: unknown[] = []) =>
          publicRows((await db.query(sql, values)).rows);
        return {
          organisations: await rows(
            "SELECT o.id,o.name,o.kind,m.role,m.arrangement FROM accounts.organisations o JOIN accounts.memberships m ON m.organisation_id=o.id WHERE m.person_id=$1 ORDER BY o.name",
            [auth.id],
          ),
          memberships: await rows(
            "SELECT m.id,m.organisation_id,m.person_id,p.display_name,p.email,m.role,m.arrangement FROM accounts.memberships m JOIN accounts.people p ON p.id=m.person_id ORDER BY p.display_name",
          ),
          networks: await rows(
            "SELECT id,name,purpose,owner_id FROM accounts.networks ORDER BY name",
          ),
          networkMembers: await rows(
            "SELECT m.id,m.network_id,m.person_id,p.display_name,p.email FROM accounts.network_members m JOIN accounts.people p ON p.id=m.person_id ORDER BY p.display_name",
          ),
          invitations: await rows(
            "SELECT i.id,i.kind,i.sender_id,p.display_name AS sender_name,i.email,i.organisation_id,i.network_id,accounts.invitation_scope(i.id) AS scope_name,i.role,i.arrangement,i.relationship,i.purpose,i.status,i.expires_at FROM accounts.invitations i JOIN accounts.people p ON p.id=i.sender_id ORDER BY i.created_at DESC",
          ),
          relationships: await rows(
            "SELECT r.id,r.initiator_id,r.recipient_id,a.display_name AS initiator_name,b.display_name AS recipient_name,r.kind,r.purpose,r.organisation_id,o.name AS organisation_name,r.status FROM accounts.relationships r JOIN accounts.people a ON a.id=r.initiator_id JOIN accounts.people b ON b.id=r.recipient_id LEFT JOIN accounts.organisations o ON o.id=r.organisation_id ORDER BY r.created_at DESC",
          ),
          verifications: await rows(
            "SELECT v.*,p.display_name,p.email FROM accounts.verifications v JOIN accounts.people p ON p.id=v.person_id WHERE v.person_id=$1 ORDER BY v.created_at DESC",
            [auth.id],
          ),
          reviewQueue: auth.reviewer
            ? await rows(
                "SELECT v.*,p.display_name,p.email FROM accounts.verifications v JOIN accounts.people p ON p.id=v.person_id WHERE v.person_id<>$1 ORDER BY v.created_at DESC LIMIT 200",
                [auth.id],
              )
            : [],
          grants: await rows(
            "SELECT id,relationship_id,owner_id,recipient_id,permission,purpose,expires_at,revoked_at FROM accounts.access_grants ORDER BY created_at DESC",
          ),
        };
      },
    );
  });
  app.get("/api/account/subscriptions", async (request) => {
    const auth = requireAuth(await authenticate(request));
    return transaction(
      { actor: auth.id, reviewer: auth.reviewer },
      async (db) => {
        const personal = publicRows(
          (
            await db.query(
              "SELECT s.id,s.plan_code,s.status,s.organisation_id,NULL::text AS organisation_name,so.name AS sponsor_organisation_name,s.created_at FROM accounts.plan_selections s LEFT JOIN accounts.organisations so ON so.id=s.sponsor_org_id WHERE s.person_id=$1",
              [auth.id],
            )
          ).rows,
        );
        const organisations = publicRows(
          (
            await db.query(
              "SELECT s.id,s.plan_code,s.status,s.organisation_id,o.name AS organisation_name,s.created_at FROM accounts.plan_selections s JOIN accounts.organisations o ON o.id=s.organisation_id JOIN accounts.memberships m ON m.organisation_id=o.id WHERE m.person_id=$1 AND m.role IN ('owner','administrator') ORDER BY o.name",
              [auth.id],
            )
          ).rows,
        );
        const choice =
          publicRows(
            (
              await db.query(
                "SELECT plan_code,organisation_id FROM accounts.billing_choices WHERE person_id=$1",
                [auth.id],
              )
            ).rows,
          )[0] ?? null;
        return { personal: personal[0] ?? null, organisations, choice };
      },
    );
  });
  app.get("/api/account/subscriptions/usage", async (request) => {
    const auth = requireAuth(await authenticate(request));
    return transaction(
      { actor: auth.id, reviewer: auth.reviewer },
      async (db) => {
        const usage = async (where: string, values: unknown[]) => {
          const row = (
            await db.query(
              `SELECT COALESCE(sum(tokens) FILTER (WHERE created_at >= now()-interval '5 hours'),0)::bigint AS five_hour,
                  COALESCE(sum(tokens) FILTER (WHERE created_at >= now()-interval '7 days'),0)::bigint AS week,
                  COALESCE(sum(tokens) FILTER (WHERE created_at >= now()-interval '30 days'),0)::bigint AS month,
                  COALESCE(bool_or(estimated) FILTER (WHERE created_at >= now()-interval '30 days'),false) AS estimated
           FROM accounts.learning_usage WHERE status<>'released' AND ${where}`,
              values,
            )
          ).rows[0];
          return {
            fiveHour: Number(row.five_hour),
            week: Number(row.week),
            month: Number(row.month),
            estimated: row.estimated === true,
          };
        };
        const personalRow = (
          await db.query(
            "SELECT plan_code,sponsor_org_id FROM accounts.plan_selections WHERE person_id=$1",
            [auth.id],
          )
        ).rows[0];
        const personalCode = (personalRow?.plan_code ??
          "care-worker-direct") as keyof typeof subscriptionPlanCatalog;
        const personalPlan = subscriptionPlanCatalog[personalCode];
        const personalUsage = await usage("person_id=$1", [auth.id]);
        const personal = {
          planCode: personalCode,
          planName: personalPlan.name,
          priceMonthlyGbp:
            personalCode === "care-worker-sponsored"
              ? 0
              : personalPlan.priceMonthlyGbp,
          includedTokens: personalPlan.includedTokens,
          usedThisMonthTokens: personalUsage.month,
          fiveHours: {
            usedTokens: personalUsage.fiveHour,
            limitTokens: personalPlan.fiveHourTokens,
          },
          week: {
            usedTokens: personalUsage.week,
            limitTokens: personalPlan.weeklyTokens,
          },
          isOrganisation: false,
          organisationName: null,
          includedSeats: personalPlan.includedSeats,
          usedSeats: 1,
          usedTokensAreEstimated: personalUsage.estimated,
        };
        const managed = (
          await db.query(
            "SELECT s.plan_code,o.id AS organisation_id,o.name FROM accounts.plan_selections s JOIN accounts.organisations o ON o.id=s.organisation_id JOIN accounts.memberships m ON m.organisation_id=o.id WHERE m.person_id=$1 AND m.role IN ('owner','administrator') ORDER BY o.name",
            [auth.id],
          )
        ).rows;
        const organisations = await Promise.all(
          managed.map(async (org) => {
            const code = org.plan_code as keyof typeof subscriptionPlanCatalog;
            const plan = subscriptionPlanCatalog[code];
            const totals = await usage("organisation_id=$1", [
              org.organisation_id,
            ]);
            const seats = Number(
              (
                await db.query(
                  "SELECT count(*)::int AS count FROM accounts.plan_selections WHERE sponsor_org_id=$1 AND plan_code='care-worker-sponsored'",
                  [org.organisation_id],
                )
              ).rows[0].count,
            );
            return {
              planCode: code,
              planName: plan.name,
              priceMonthlyGbp: plan.priceMonthlyGbp,
              includedTokens: plan.includedTokens,
              usedThisMonthTokens: totals.month,
              fiveHours: {
                usedTokens: totals.fiveHour,
                limitTokens: plan.fiveHourTokens,
              },
              week: { usedTokens: totals.week, limitTokens: plan.weeklyTokens },
              isOrganisation: true,
              organisationName: org.name as string,
              includedSeats: plan.includedSeats,
              usedSeats: seats,
              usedTokensAreEstimated: totals.estimated,
            };
          }),
        );
        return { personal: personalRow ? personal : null, organisations };
      },
    );
  });
  app.post("/api/account/subscriptions/choice", (request) =>
    mutate(request, async (db, auth) => {
      const input = billingChoiceSchema.parse(request.body);
      await applySignupChoice(db, auth.id, input.planCode);
      return { saved: true };
    }),
  );
  app.post("/api/account/subscriptions/select", (request) =>
    mutate(request, async (db, auth) => {
      const input = selectSubscriptionPlanSchema.parse(request.body);
      const workspacePlans = [
        "care-home-workspace",
        "assessor-business-workspace",
      ];
      const isWorkspace = workspacePlans.includes(input.planCode);
      if (isWorkspace !== Boolean(input.organisationId))
        fail(400, "Choose an organisation for a workspace plan.");
      if (!isWorkspace) {
        await applySignupChoice(db, auth.id, input.planCode);
        const inserted = (
          await db.query(
            "SELECT id,plan_code,status,organisation_id,created_at FROM accounts.plan_selections WHERE person_id=$1",
            [auth.id],
          )
        ).rows[0];
        await audit(
          db,
          auth.id,
          "subscription.plan_selected_mock",
          inserted.id,
        );
        return { ...inserted, paymentState: "not-connected" };
      }
      await manager(db, input.organisationId!);
      const expectedKind =
        input.planCode === "care-home-workspace"
          ? "care-home"
          : "assessment-business";
      const org = (
        await db.query("SELECT kind FROM accounts.organisations WHERE id=$1", [
          input.organisationId,
        ])
      ).rows[0];
      if (!org || org.kind !== expectedKind)
        fail(400, "This workspace plan does not match the organisation type.");
      await db.query(
        "DELETE FROM accounts.plan_selections WHERE organisation_id=$1",
        [input.organisationId],
      );
      const inserted = (
        await db.query(
          "INSERT INTO accounts.plan_selections(person_id,organisation_id,plan_code,status,selected_by) VALUES($1,$2,$3,$4,$5) RETURNING id,plan_code,status,organisation_id,created_at",
          [
            isWorkspace ? null : auth.id,
            input.organisationId ?? null,
            input.planCode,
            "mock-selected",
            auth.id,
          ],
        )
      ).rows[0];
      await audit(db, auth.id, "subscription.plan_selected_mock", inserted.id);
      await rememberBillingChoice(
        db,
        auth.id,
        input.planCode,
        input.organisationId ?? null,
      );
      return { ...inserted, paymentState: "not-connected" };
    }),
  );
  app.post("/api/account/subscriptions/sponsor", (request) =>
    mutate(request, async (db, auth) => {
      const input = sponsorLearnerSchema.parse(request.body);
      await manager(db, input.organisationId);
      const workspace = (
        await db.query(
          "SELECT s.id FROM accounts.plan_selections s JOIN accounts.organisations o ON o.id=s.organisation_id WHERE s.organisation_id=$1 AND s.plan_code=CASE o.kind WHEN 'care-home' THEN 'care-home-workspace' WHEN 'assessment-business' THEN 'assessor-business-workspace' ELSE '' END",
          [input.organisationId],
        )
      ).rows[0];
      if (!workspace)
        fail(409, "Select a workspace plan before sponsoring learner access.");
      const membership = (
        await db.query(
          "SELECT id FROM accounts.memberships WHERE organisation_id=$1 AND person_id=$2 AND role IN ('carer','assessor','colleague')",
          [input.organisationId, input.personId],
        )
      ).rows[0];
      if (!membership)
        fail(400, "Choose a learner who is a member of this organisation.");
      const workspaceCode = (
        await db.query(
          "SELECT plan_code FROM accounts.plan_selections WHERE organisation_id=$1",
          [input.organisationId],
        )
      ).rows[0].plan_code as keyof typeof subscriptionPlanCatalog;
      const sponsoredSeats = Number(
        (
          await db.query(
            "SELECT count(*)::int AS count FROM accounts.plan_selections WHERE sponsor_org_id=$1 AND person_id<>$2 AND plan_code='care-worker-sponsored'",
            [input.organisationId, input.personId],
          )
        ).rows[0].count,
      );
      if (
        sponsoredSeats >= subscriptionPlanCatalog[workspaceCode].includedSeats
      )
        fail(
          409,
          "All included sponsored learner seats are assigned. Increase the workspace plan to add more.",
        );
      await db.query(
        "DELETE FROM accounts.plan_selections WHERE person_id=$1",
        [input.personId],
      );
      const inserted = (
        await db.query(
          "INSERT INTO accounts.plan_selections(person_id,sponsor_org_id,plan_code,status,selected_by) VALUES($1,$2,'care-worker-sponsored','mock-selected',$3) RETURNING id",
          [input.personId, input.organisationId, auth.id],
        )
      ).rows[0];
      await audit(
        db,
        auth.id,
        "subscription.learner_sponsored_mock",
        inserted.id,
      );
      return {
        id: inserted.id,
        status: "mock-assigned",
        paymentState: "not-connected",
      };
    }),
  );
  app.post("/api/account/organisations", (request) =>
    mutate(request, async (db, auth) => {
      const input = createOrganisationSchema.parse(request.body);
      await verified(db, auth.id);
      const org = (
        await db.query(
          "INSERT INTO accounts.organisations(name,kind,creator_id) VALUES($1,$2,$3) RETURNING id",
          [input.name, input.kind, auth.id],
        )
      ).rows[0];
      await db.query(
        "INSERT INTO accounts.memberships(organisation_id,person_id,role,arrangement) VALUES($1,$2,'owner','member')",
        [org.id, auth.id],
      );
      await audit(db, auth.id, "organisation.created", org.id);
      return org;
    }),
  );
  app.post("/api/account/networks", (request) =>
    mutate(request, async (db, auth) => {
      const input = createNetworkSchema.parse(request.body);
      await verified(db, auth.id);
      const network = (
        await db.query(
          "INSERT INTO accounts.networks(name,purpose,owner_id) VALUES($1,$2,$3) RETURNING id",
          [input.name, input.purpose, auth.id],
        )
      ).rows[0];
      await db.query(
        "INSERT INTO accounts.network_members(network_id,person_id) VALUES($1,$2)",
        [network.id, auth.id],
      );
      await audit(db, auth.id, "network.created", network.id);
      return network;
    }),
  );
  app.post("/api/account/invitations", (request) =>
    mutate(request, async (db, auth) => {
      const input = inviteSchema.parse(request.body);
      await verified(db, auth.id);
      if (input.email === auth.email)
        fail(400, "Invite another person using their account email.");
      if (input.kind === "organisation") {
        await manager(db, input.organisationId!);
        if (
          input.role === "administrator" &&
          (
            await db.query(
              "SELECT role FROM accounts.memberships WHERE organisation_id=$1 AND person_id=$2",
              [input.organisationId, auth.id],
            )
          ).rows[0]?.role !== "owner"
        )
          fail(403, "Only the owner can appoint an administrator.");
      }
      if (input.kind === "network") await networkOwner(db, input.networkId!);
      if (
        input.kind === "relationship" &&
        input.organisationId &&
        !(
          await db.query("SELECT accounts.org_member($1) AS ok", [
            input.organisationId,
          ])
        ).rows[0].ok
      )
        fail(
          403,
          "You must belong to the organisation used for this relationship.",
        );
      if (input.relationship === "internal-assessor" && !input.organisationId)
        fail(
          400,
          "An internal assessor relationship needs an organisation scope.",
        );
      // Retire expired invitations so a new invitation can be sent.
      await db.query(
        "UPDATE accounts.invitations SET status='cancelled' WHERE sender_id=$1 AND status='pending' AND expires_at<=now()",
        [auth.id],
      );
      const invitation = (
        await db.query(
          "INSERT INTO accounts.invitations(kind,sender_id,email,organisation_id,network_id,role,arrangement,relationship,purpose) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id",
          [
            input.kind,
            auth.id,
            input.email,
            input.organisationId ?? null,
            input.networkId ?? null,
            input.role ?? null,
            input.arrangement ?? null,
            input.relationship ?? null,
            input.purpose,
          ],
        )
      ).rows[0];
      await db.query(
        "INSERT INTO accounts.mail_outbox(actor_id,recipient,subject,body) VALUES($1,$2,$3,$4)",
        [
          auth.id,
          input.email,
          "Organon connection invitation",
          `You have been invited to an Organon ${input.kind}.\nPurpose: ${input.purpose}\nSign in or register with this email at ${config.origins[0]}/?account=1 to review the invitation. Invitations expire after seven days. No learning records are shared by accepting.`,
        ],
      );
      await audit(db, auth.id, "invitation.created", invitation.id);
      return invitation;
    }),
  );
  app.post("/api/account/invitations/:id/decision", (request) =>
    mutate(request, async (db, auth) => {
      const id = idOf(request),
        { decision } = invitationDecisionSchema.parse(request.body);
      const invitation = (
        await db.query(
          "SELECT * FROM accounts.invitations WHERE id=$1 FOR UPDATE",
          [id],
        )
      ).rows[0];
      if (!invitation) fail(404, "Invitation not found.");
      if (
        invitation.status !== "pending" ||
        new Date(invitation.expires_at).getTime() <= Date.now()
      )
        fail(409, "This invitation has expired or has already been answered.");
      if (decision === "cancel") {
        if (invitation.sender_id !== auth.id)
          fail(403, "Only the sender can cancel this invitation.");
      } else if (
        invitation.email !== auth.email ||
        invitation.sender_id === auth.id
      )
        fail(403, "Only the invited account can answer this invitation.");
      if (decision === "accept") {
        await verified(db, auth.id);
        await verified(db, invitation.sender_id);
        if (invitation.kind === "organisation") {
          // Invitations remain valid only while the sender still manages the organisation.
          if (
            !(
              await db.query(
                "SELECT accounts.person_org_manager($1,$2) AS ok",
                [invitation.sender_id, invitation.organisation_id],
              )
            ).rows[0].ok
          )
            fail(
              409,
              "The sender no longer manages this organisation. Ask for a new invitation.",
            );
          await db.query(
            "INSERT INTO accounts.memberships(organisation_id,person_id,role,arrangement) VALUES($1,$2,$3,$4) ON CONFLICT(organisation_id,person_id) DO NOTHING",
            [
              invitation.organisation_id,
              auth.id,
              invitation.role,
              invitation.arrangement,
            ],
          );
        } else if (invitation.kind === "network") {
          if (
            !(
              await db.query(
                "SELECT accounts.person_network_owner($1,$2) AS ok",
                [invitation.sender_id, invitation.network_id],
              )
            ).rows[0].ok
          )
            fail(409, "This network invitation is no longer valid.");
          await db.query(
            "INSERT INTO accounts.network_members(network_id,person_id) VALUES($1,$2) ON CONFLICT(network_id,person_id) DO NOTHING",
            [invitation.network_id, auth.id],
          );
        } else {
          if (
            invitation.organisation_id &&
            !(
              await db.query("SELECT accounts.person_org_member($1,$2) AS ok", [
                invitation.sender_id,
                invitation.organisation_id,
              ])
            ).rows[0].ok
          )
            fail(409, "The sender no longer belongs to this organisation.");
          if (
            invitation.relationship === "internal-assessor" &&
            !(
              await db.query("SELECT accounts.org_member($1) AS ok", [
                invitation.organisation_id,
              ])
            ).rows[0].ok
          )
            fail(
              403,
              "Internal assessor relationships require both people to belong to the organisation.",
            );
          await db.query(
            "INSERT INTO accounts.relationships(initiator_id,recipient_id,organisation_id,kind,purpose,invitation_id) VALUES($1,$2,$3,$4,$5,$6)",
            [
              invitation.sender_id,
              auth.id,
              invitation.organisation_id,
              invitation.relationship,
              invitation.purpose,
              id,
            ],
          );
        }
      }
      const status = {
        accept: "accepted",
        decline: "declined",
        cancel: "cancelled",
      }[decision];
      await db.query("UPDATE accounts.invitations SET status=$2 WHERE id=$1", [
        id,
        status,
      ]);
      await audit(db, auth.id, `invitation.${status}`, id);
      return { ok: true };
    }),
  );
  app.patch("/api/account/memberships/:id", (request) =>
    mutate(request, async (db, auth) => {
      const input = z
        .strictObject({
          role: z.enum(["administrator", "carer", "assessor", "colleague"]),
          arrangement: z.enum([
            "employee",
            "self-employed",
            "external",
            "member",
          ]),
        })
        .parse(request.body);
      await verified(db, auth.id);
      const member = (
        await db.query(
          "SELECT * FROM accounts.memberships WHERE id=$1 FOR UPDATE",
          [idOf(request)],
        )
      ).rows[0];
      if (!member) fail(404, "Membership not found.");
      await manager(db, member.organisation_id);
      if (member.role === "owner")
        fail(409, "Ownership changes require operator review.");
      const actingRole = (
        await db.query(
          "SELECT role FROM accounts.memberships WHERE organisation_id=$1 AND person_id=$2",
          [member.organisation_id, auth.id],
        )
      ).rows[0]?.role;
      if (
        (input.role === "administrator" || member.role === "administrator") &&
        actingRole !== "owner"
      )
        fail(403, "Only the owner can appoint or change administrators.");
      await db.query(
        "UPDATE accounts.memberships SET role=$2,arrangement=$3 WHERE id=$1",
        [member.id, input.role, input.arrangement],
      );
      await audit(db, auth.id, "membership.updated", member.id);
      return { ok: true };
    }),
  );
  app.delete("/api/account/memberships/:id", (request) =>
    mutate(request, async (db, auth) => {
      const member = (
        await db.query(
          "SELECT * FROM accounts.memberships WHERE id=$1 FOR UPDATE",
          [idOf(request)],
        )
      ).rows[0];
      if (!member) fail(404, "Membership not found.");
      if (member.role === "owner")
        fail(
          409,
          "The owner must keep their membership. Ownership changes require operator review.",
        );
      if (member.person_id !== auth.id)
        await manager(db, member.organisation_id);
      // Administrators cannot remove other administrators.
      const actingRole = (
        await db.query(
          "SELECT role FROM accounts.memberships WHERE organisation_id=$1 AND person_id=$2",
          [member.organisation_id, auth.id],
        )
      ).rows[0]?.role;
      if (
        member.person_id !== auth.id &&
        member.role === "administrator" &&
        actingRole !== "owner"
      )
        fail(403, "Only the owner can remove an administrator.");
      await db.query("DELETE FROM accounts.memberships WHERE id=$1", [
        member.id,
      ]);
      await audit(db, auth.id, "membership.removed", member.id);
      return { ok: true };
    }),
  );
  app.delete("/api/account/network-members/:id", (request) =>
    mutate(request, async (db, auth) => {
      const member = (
        await db.query(
          "SELECT m.*,n.owner_id FROM accounts.network_members m JOIN accounts.networks n ON n.id=m.network_id WHERE m.id=$1 FOR UPDATE OF m",
          [idOf(request)],
        )
      ).rows[0];
      if (!member) fail(404, "Network membership not found.");
      if (member.person_id === member.owner_id)
        fail(409, "The network owner must keep their membership.");
      if (member.person_id !== auth.id)
        await networkOwner(db, member.network_id);
      await db.query("DELETE FROM accounts.network_members WHERE id=$1", [
        member.id,
      ]);
      await audit(db, auth.id, "network-member.removed", member.id);
      return { ok: true };
    }),
  );
  app.post("/api/account/relationships/:id/revoke", (request) =>
    mutate(request, async (db, auth) => {
      const relation = (
        await db.query(
          "UPDATE accounts.relationships SET status='revoked' WHERE id=$1 AND status='active' RETURNING id",
          [idOf(request)],
        )
      ).rows[0];
      if (!relation) fail(404, "Active relationship not found.");
      await db.query(
        "UPDATE accounts.access_grants SET revoked_at=now() WHERE relationship_id=$1 AND revoked_at IS NULL",
        [relation.id],
      );
      await audit(db, auth.id, "relationship.revoked", relation.id);
      return { ok: true };
    }),
  );
  app.post("/api/account/verifications", (request) =>
    mutate(request, async (db, auth) => {
      const input = verificationRequestSchema.parse(request.body);
      if (input.kind === "professional-credential") await verified(db, auth.id);
      if (
        input.kind === "identity" &&
        (
          await db.query("SELECT accounts.identity_verified($1) AS ok", [
            auth.id,
          ])
        ).rows[0].ok
      )
        fail(409, "Your identity already has an active approval.");
      const check = (
        await db.query(
          "INSERT INTO accounts.verifications(person_id,kind,legal_name,method,issuer,reference) VALUES($1,$2,$3,$4,$5,$6) RETURNING id",
          [
            auth.id,
            input.kind,
            input.legalName,
            input.method,
            input.issuer,
            input.reference,
          ],
        )
      ).rows[0];
      await audit(db, auth.id, "verification.requested", check.id);
      return check;
    }),
  );
  app.post("/api/account/verifications/:id/decision", (request) =>
    mutate(request, async (db, auth) => {
      if (!auth.reviewer)
        fail(403, "Only an authorised identity reviewer can decide a check.");
      const input = verificationDecisionSchema.parse(request.body),
        id = idOf(request);
      const check = (
        await db.query(
          "SELECT * FROM accounts.verifications WHERE id=$1 FOR UPDATE",
          [id],
        )
      ).rows[0];
      if (!check) fail(404, "Verification request not found.");
      if (check.person_id === auth.id)
        fail(403, "You cannot review your own identity or credentials.");
      if (
        input.status === "revoked"
          ? check.status !== "approved"
          : check.status !== "pending"
      )
        fail(
          409,
          "This check has already been decided. Refresh the review queue.",
        );
      if (
        check.kind === "professional-credential" &&
        input.status === "approved"
      )
        await verified(db, check.person_id);
      await db.query(
        "UPDATE accounts.verifications SET status=$2,evidence_reference=$3,notes=$4,reviewed_by=$5,reviewed_at=now() WHERE id=$1",
        [id, input.status, input.evidenceReference, input.notes, auth.id],
      );
      await audit(db, auth.id, `verification.${input.status}`, id);
      return { ok: true };
    }),
  );
  app.post("/api/account/grants", (request) =>
    mutate(request, async (db, auth) => {
      const input = grantSchema.parse(request.body);
      await verified(db, auth.id);
      const expires = new Date(input.expiresAt).getTime();
      if (expires <= Date.now() || expires > Date.now() + 366 * 86400000)
        fail(400, "Choose an expiry within the next year.");
      const relationship = (
        await db.query(
          "SELECT * FROM accounts.relationships WHERE id=$1 AND status='active' FOR UPDATE",
          [input.relationshipId],
        )
      ).rows[0];
      if (!relationship)
        fail(404, "An active, accepted relationship is required.");
      const recipient =
        relationship.initiator_id === auth.id
          ? relationship.recipient_id
          : relationship.initiator_id;
      await verified(db, recipient);
      const grant = (
        await db.query(
          "INSERT INTO accounts.access_grants(relationship_id,owner_id,recipient_id,permission,purpose,expires_at) VALUES($1,$2,$3,$4,$5,$6) RETURNING id",
          [
            relationship.id,
            auth.id,
            recipient,
            input.permission,
            input.purpose,
            input.expiresAt,
          ],
        )
      ).rows[0];
      await audit(db, auth.id, "sharing.granted", grant.id);
      return grant;
    }),
  );
  app.post("/api/account/grants/:id/revoke", (request) =>
    mutate(request, async (db, auth) => {
      const grant = (
        await db.query(
          "UPDATE accounts.access_grants SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL RETURNING id",
          [idOf(request)],
        )
      ).rows[0];
      if (!grant) fail(404, "Active sharing permission not found.");
      await audit(db, auth.id, "sharing.revoked", grant.id);
      return { ok: true };
    }),
  );
  app.get("/api/account/audit", async (request) => {
    const auth = requireAuth(await authenticate(request));
    return transaction({ actor: auth.id }, async (db) =>
      publicRows(
        (
          await db.query(
            "SELECT id,action,target_id,created_at FROM accounts.audit_events WHERE actor_id=$1 ORDER BY created_at DESC LIMIT 100",
            [auth.id],
          )
        ).rows,
      ),
    );
  });
}
