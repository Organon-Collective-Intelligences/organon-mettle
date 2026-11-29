import { z } from "zod";
export const uuid = z.uuid();
const name = z.string().trim().min(1).max(160);
const note = z.string().trim().min(3).max(1000);
export const membershipRoles = [
  "owner",
  "administrator",
  "carer",
  "assessor",
  "colleague",
] as const;
export const organisationKinds = [
  "care-home",
  "assessment-business",
  "care-provider",
  "community",
] as const;
export const workingArrangements = [
  "employee",
  "self-employed",
  "external",
  "member",
] as const;
export const relationshipKinds = [
  "colleague",
  "internal-assessor",
  "external-assessor",
  "learning-support",
] as const;
export const verificationKinds = [
  "identity",
  "professional-credential",
] as const;
export const verificationMethods = [
  "in-person",
  "live-video",
  "issuer-confirmation",
] as const;
export const verificationStates = [
  "pending",
  "approved",
  "rejected",
  "revoked",
] as const;
export const subscriptionPlanCodes = [
  "care-worker-direct",
  "care-worker-sponsored",
  "independent-assessor",
  "care-home-workspace",
  "assessor-business-workspace",
  "physio-media-studio",
] as const;
export const subscriptionPlanCatalog = {
  "care-worker-direct": {
    name: "Care worker · Direct",
    priceMonthlyGbp: 12,
    includedTokens: 1_000_000,
    fiveHourTokens: 120_000,
    weeklyTokens: 350_000,
    includedSeats: 1,
    description: "Personal learning access and practice budget.",
  },
  "care-worker-sponsored": {
    name: "Care worker · Employer sponsored",
    priceMonthlyGbp: 8,
    includedTokens: 1_000_000,
    fiveHourTokens: 120_000,
    weeklyTokens: 350_000,
    includedSeats: 1,
    description: "Per learner, funded through a care-home workspace.",
  },
  "independent-assessor": {
    name: "Independent assessor",
    priceMonthlyGbp: 29,
    includedTokens: 2_000_000,
    fiveHourTokens: 200_000,
    weeklyTokens: 700_000,
    includedSeats: 1,
    description: "Assessor learning and marking practice across organisations.",
  },
  "care-home-workspace": {
    name: "Care home workspace",
    priceMonthlyGbp: 99,
    includedTokens: 10_000_000,
    fiveHourTokens: 2_000_000,
    weeklyTokens: 4_000_000,
    includedSeats: 10,
    description:
      "Workspace plus ten learner seats and a pooled learning budget.",
  },
  "assessor-business-workspace": {
    name: "Assessor business workspace",
    priceMonthlyGbp: 79,
    includedTokens: 5_000_000,
    fiveHourTokens: 1_000_000,
    weeklyTokens: 2_000_000,
    includedSeats: 5,
    description:
      "Workspace plus five assessor seats and a pooled learning budget.",
  },
  "physio-media-studio": {
    name: "Physio specialist media",
    priceMonthlyGbp: 39,
    includedTokens: 500_000,
    fiveHourTokens: 100_000,
    weeklyTokens: 250_000,
    includedSeats: 1,
    description:
      "Publisher workspace; video generation and hosting are not included.",
  },
} as const satisfies Record<
  (typeof subscriptionPlanCodes)[number],
  {
    name: string;
    priceMonthlyGbp: number;
    includedTokens: number;
    fiveHourTokens: number;
    weeklyTokens: number;
    includedSeats: number;
    description: string;
  }
>;
export const selectSubscriptionPlanSchema = z.strictObject({
  planCode: z.enum(subscriptionPlanCodes),
  organisationId: uuid.optional(),
});
export const billingChoiceSchema = z.strictObject({
  planCode: z.enum(subscriptionPlanCodes),
});
export const signupPlanOptions = [
  { code: "care-worker-direct", label: "I am arranging access myself" },
  {
    code: "care-worker-sponsored",
    label: "My employer will sponsor my learning",
  },
  { code: "independent-assessor", label: "I am an independent assessor" },
  { code: "physio-media-studio", label: "I provide physiotherapy services" },
  {
    code: "assessor-business-workspace",
    label: "I am an assessor business owner",
  },
  { code: "care-home-workspace", label: "I am a care home owner or manager" },
] as const satisfies readonly { code: SubscriptionPlanCode; label: string }[];
export function workspaceOrganisationKind(code: SubscriptionPlanCode) {
  return code === "care-home-workspace"
    ? "care-home"
    : code === "assessor-business-workspace"
      ? "assessment-business"
      : null;
}
export const sponsorLearnerSchema = z.strictObject({
  organisationId: uuid,
  personId: uuid,
});
export const createOrganisationSchema = z.strictObject({
  name,
  kind: z.enum(organisationKinds),
});
export const createNetworkSchema = z.strictObject({ name, purpose: note });
export const inviteSchema = z
  .strictObject({
    kind: z.enum(["organisation", "network", "relationship"]),
    email: z
      .email()
      .max(254)
      .transform((value) => value.toLowerCase()),
    organisationId: uuid.optional(),
    networkId: uuid.optional(),
    role: z
      .enum(["administrator", "carer", "assessor", "colleague"])
      .optional(),
    arrangement: z.enum(workingArrangements).optional(),
    relationship: z.enum(relationshipKinds).optional(),
    purpose: note,
  })
  .superRefine((value, context) => {
    const valid =
      value.kind === "organisation"
        ? !!value.organisationId &&
          !!value.role &&
          !!value.arrangement &&
          !value.networkId &&
          !value.relationship
        : value.kind === "network"
          ? !!value.networkId &&
            !value.organisationId &&
            !value.role &&
            !value.arrangement &&
            !value.relationship
          : !!value.relationship &&
            !value.networkId &&
            !value.role &&
            !value.arrangement;
    if (!valid)
      context.addIssue({
        code: "custom",
        message: "Choose the scope and role appropriate to this invitation.",
      });
  });
export const verificationRequestSchema = z
  .strictObject({
    kind: z.enum(verificationKinds),
    legalName: name,
    method: z.enum(verificationMethods),
    issuer: z.string().trim().max(160),
    reference: z.string().trim().max(160),
    consent: z.literal(true),
  })
  .superRefine((value, context) => {
    if (
      value.kind === "professional-credential" &&
      (!value.issuer ||
        !value.reference ||
        value.method !== "issuer-confirmation")
    )
      context.addIssue({
        code: "custom",
        message:
          "Professional checks require an issuer, credential reference and issuer confirmation.",
      });
    if (value.kind === "identity" && (value.issuer || value.reference))
      context.addIssue({
        code: "custom",
        message:
          "Identity requests do not collect document numbers or issuer references.",
      });
    if (value.kind === "identity" && value.method === "issuer-confirmation")
      context.addIssue({
        code: "custom",
        message: "Identity checks require an in-person or live-video review.",
      });
  });
export const verificationDecisionSchema = z.strictObject({
  status: z.enum(["approved", "rejected", "revoked"]),
  evidenceReference: z.string().trim().min(3).max(160),
  notes: z.string().trim().min(3).max(1000),
  examined: z.literal(true),
});
export const invitationDecisionSchema = z.strictObject({
  decision: z.enum(["accept", "decline", "cancel"]),
});
export const grantSchema = z.strictObject({
  relationshipId: uuid,
  permission: z.enum(["learning-progress", "assessment-evidence"]),
  purpose: z.string().trim().min(3).max(500),
  expiresAt: z.iso.datetime(),
});
export interface Person {
  id: string;
  displayName: string;
  email: string;
  identityVerified: boolean;
  professionalVerified: boolean;
}
export interface AccountSession {
  authenticated: boolean;
  user: Person | null;
  reviewer: boolean;
  csrfToken: string | null;
  twoFactor: boolean;
}
export interface Organisation {
  id: string;
  name: string;
  kind: string;
  role: string;
  arrangement: string;
}
export interface Membership {
  id: string;
  organisationId: string;
  personId: string;
  displayName: string;
  email: string;
  role: string;
  arrangement: string;
}
export interface Network {
  id: string;
  name: string;
  purpose: string;
  ownerId: string;
}
export interface NetworkMember {
  id: string;
  networkId: string;
  personId: string;
  displayName: string;
  email: string;
}
export interface Invitation {
  id: string;
  kind: string;
  senderId: string;
  senderName: string;
  email: string;
  organisationId: string | null;
  networkId: string | null;
  scopeName: string | null;
  role: string | null;
  arrangement: string | null;
  relationship: string | null;
  purpose: string;
  status: string;
  expiresAt: string;
}
export interface Relationship {
  id: string;
  initiatorId: string;
  recipientId: string;
  initiatorName: string;
  recipientName: string;
  kind: string;
  purpose: string;
  organisationId: string | null;
  organisationName: string | null;
  status: string;
}
export interface Verification {
  id: string;
  personId: string;
  displayName: string;
  email: string;
  kind: string;
  legalName: string;
  method: string;
  issuer: string;
  reference: string;
  status: string;
  evidenceReference: string | null;
  notes: string | null;
  reviewedBy: string | null;
  createdAt: string;
}
export interface AccessGrant {
  id: string;
  relationshipId: string;
  ownerId: string;
  recipientId: string;
  permission: string;
  purpose: string;
  expiresAt: string;
  revokedAt: string | null;
}
export interface AccountOverview {
  organisations: Organisation[];
  memberships: Membership[];
  networks: Network[];
  networkMembers: NetworkMember[];
  invitations: Invitation[];
  relationships: Relationship[];
  verifications: Verification[];
  reviewQueue: Verification[];
  grants: AccessGrant[];
}
export type SubscriptionPlanCode = (typeof subscriptionPlanCodes)[number];
export interface BillingChoice {
  planCode: SubscriptionPlanCode;
  organisationId: string | null;
}
export interface PlanSelection {
  id: string;
  planCode: SubscriptionPlanCode;
  status: "mock-selected" | "awaiting-sponsor";
  organisationId: string | null;
  organisationName: string | null;
  sponsorOrganisationName?: string | null;
  createdAt: string;
}
export interface UsageWindow {
  usedTokens: number;
  limitTokens: number;
}
export interface LearningBudget {
  planCode: SubscriptionPlanCode;
  planName: string;
  priceMonthlyGbp: number;
  includedTokens: number;
  usedThisMonthTokens: number;
  fiveHours: UsageWindow;
  week: UsageWindow;
  isOrganisation: boolean;
  organisationName: string | null;
  includedSeats: number;
  usedSeats: number;
  usedTokensAreEstimated: boolean;
}
export type InviteInput = z.infer<typeof inviteSchema>;

/** Only a user's own fixed-host inference routes; never custom endpoint URLs. */
export const personalProviders = ["openai", "mistral-eu"] as const;
export const personalProviderSchema = z.enum(personalProviders);
export const savePersonalProviderSchema = z.strictObject({
  model: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/),
  apiKey: z
    .string()
    .trim()
    .min(8)
    .max(4096)
    .regex(/^[a-zA-Z0-9_-]+$/),
});
export const personalProviderStatusSchema = z.strictObject({
  provider: personalProviderSchema,
  configured: z.boolean(),
  model: z.string().nullable(),
  updatedAt: z.iso.datetime().nullable(),
});
export const personalProviderSettingsSchema = z.strictObject({
  providers: z.array(personalProviderStatusSchema).length(2),
});
export type PersonalProvider = z.infer<typeof personalProviderSchema>;
export type PersonalProviderStatus = z.infer<
  typeof personalProviderStatusSchema
>;

export const serviceConnectionProviders = ["google", "microsoft"] as const;
export const serviceConnectionProviderSchema = z.enum(
  serviceConnectionProviders,
);
export const serviceConnectionResources = ["calendar", "email"] as const;
export const serviceConnectionResourceSchema = z.enum(
  serviceConnectionResources,
);
export const serviceConnectionStatusSchema = z.strictObject({
  id: uuid.nullable(),
  provider: serviceConnectionProviderSchema,
  resource: serviceConnectionResourceSchema,
  providerName: z.string(),
  configured: z.boolean(),
  connected: z.boolean(),
  accountEmail: z.string().nullable(),
  displayName: z.string().nullable(),
  scopes: z.array(z.string()),
  updatedAt: z.iso.datetime().nullable(),
});
export const serviceConnectionsResponseSchema = z.strictObject({
  providers: z.array(serviceConnectionStatusSchema).length(4),
});
export const calendarMeetingProposalInputSchema = z.strictObject({
  title: z.string().trim().min(1).max(160),
  startAt: z.iso.datetime(),
  endAt: z.iso.datetime(),
  timeZone: z.string().trim().min(1).max(100),
  attendees: z.array(z.email()).max(20),
  message: z.string().trim().max(1200).default(""),
});
export const calendarMeetingProposalSchema = z.strictObject({
  id: uuid,
  provider: serviceConnectionProviderSchema,
  title: z.string(),
  startAt: z.iso.datetime(),
  endAt: z.iso.datetime(),
  timeZone: z.string(),
  attendees: z.array(z.string()),
  message: z.string(),
  status: z.string(),
  expiresAt: z.iso.datetime(),
  meetingUrl: z.url().nullable().optional(),
});
export const calendarAvailabilityResponseSchema = z.strictObject({
  provider: serviceConnectionProviderSchema,
  accountEmail: z.email(),
  busy: z.array(
    z.strictObject({ startAt: z.iso.datetime(), endAt: z.iso.datetime() }),
  ),
});
export const emailSendProposalInputSchema = z.strictObject({
  recipients: z.array(z.email()).min(1).max(20),
  subject: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .refine((value) => !/[\r\n]/.test(value)),
  body: z.string().trim().min(1).max(5000),
});
export const emailSendProposalSchema = z.strictObject({
  id: uuid,
  provider: serviceConnectionProviderSchema,
  recipients: z.array(z.string()),
  subject: z.string(),
  body: z.string(),
  status: z.string(),
  expiresAt: z.iso.datetime(),
  providerMessageId: z.string().nullable().optional(),
});
export type CalendarAvailabilityResponse = z.infer<
  typeof calendarAvailabilityResponseSchema
>;
export type ServiceConnectionProvider = z.infer<
  typeof serviceConnectionProviderSchema
>;
export type ServiceConnectionResource = z.infer<
  typeof serviceConnectionResourceSchema
>;
export type ServiceConnectionStatus = z.infer<
  typeof serviceConnectionStatusSchema
>;
export type CalendarMeetingProposal = z.infer<
  typeof calendarMeetingProposalSchema
>;
export type EmailSendProposal = z.infer<typeof emailSendProposalSchema>;
