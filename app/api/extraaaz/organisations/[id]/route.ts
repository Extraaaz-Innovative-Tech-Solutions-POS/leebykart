import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { ValidationError } from "@/lib/api/errors";
import { requireMemberRole } from "@/lib/extraaaz/access";
import {
  decideKyc,
  inviteMember,
  loadVisibleOrganisation,
  setSuspended,
  submitKyc,
} from "@/lib/extraaaz/organisations";
import { networkRoute, searchParam } from "@/lib/extraaaz/route";
import { checkDomain, getBrandPolicy, saveBrand, saveBrandPolicy } from "@/lib/extraaaz/brand-admin";
import { brandForOrganisation } from "@/lib/extraaaz/branding";

type Params = { id: string };

const ActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("submit_kyc"),
    legalName: z.string().trim().min(2).max(160),
    gstin: z.string().trim().optional(),
    pan: z.string().trim(),
    phone: z.string().trim().optional(),
    bankAccountName: z.string().trim().min(2).max(160),
    ifsc: z.string().trim(),
    accountNumber: z.string().trim().regex(/^\d{9,18}$/, "Account number is 9 to 18 digits"),
    agreementUrl: z.string().trim().url(),
    documents: z.array(z.object({ label: z.string().max(80), url: z.string().url() })).max(10).optional(),
  }),
  z.object({
    action: z.literal("decide_kyc"),
    decision: z.enum(["approved", "rejected"]),
    note: z.string().trim().max(500).optional(),
  }),
  z.object({
    action: z.literal("suspend"),
    suspended: z.boolean(),
    reason: z.string().trim().max(500).optional(),
  }),
  z.object({
    action: z.literal("invite"),
    email: z.string().trim().toLowerCase().email(),
    role: z.enum(["owner", "finance", "support", "staff"]),
  }),
  z.object({
    action: z.literal("brand"),
    displayName: z.string().trim().max(120).optional(),
    logoUrl: z.string().trim().max(1000).optional(),
    primaryColor: z.string().trim().max(7).optional(),
    accentColor: z.string().trim().max(7).optional(),
    subdomain: z.string().trim().max(42).optional(),
    customDomain: z.string().trim().max(253).optional(),
    supportEmail: z.union([z.literal(""), z.string().trim().toLowerCase().email()]).optional(),
    supportPhone: z.string().trim().max(20).optional(),
    helpPage: z.string().max(20000).optional(),
    poweredByVisible: z.boolean().optional(),
    senderName: z.string().trim().max(120).optional(),
    senderEmail: z.union([z.literal(""), z.string().trim().toLowerCase().email()]).optional(),
  }),
  z.object({ action: z.literal("check_domain") }),
  z.object({
    action: z.literal("brand_policy"),
    franchise: z.object({ logo: z.boolean(), colors: z.boolean(), domain: z.boolean(), sender: z.boolean() }),
    distributor: z.object({ logo: z.boolean(), colors: z.boolean(), domain: z.boolean(), sender: z.boolean() }),
  }),
]);

function redact<T extends { kyc?: unknown; invites?: unknown }>(org: T) {
  const kyc = (org.kyc ?? {}) as Record<string, unknown> & { bank?: Record<string, unknown> };
  const { accountSealed: _sealed, ...bank } = kyc.bank ?? {};
  const invites = Array.isArray(org.invites)
    ? (org.invites as Array<Record<string, unknown>>).map(({ tokenHash: _hash, ...rest }) => rest)
    : [];
  return { ...org, kyc: { ...kyc, bank }, invites };
}

export const GET = networkRoute<Params>("organisations:read", async ({ request, params, viewer }) => {
  const org = await loadVisibleOrganisation(viewer, params.id);
  if (searchParam(request, "brand") === "1") {
    return successResponse({
      organisation: { _id: String(org._id), name: org.name, kind: org.kind, brand: org.brand ?? {} },
      resolved: await brandForOrganisation(String(org._id)),
      policy: await getBrandPolicy(),
    });
  }
  return successResponse({ organisation: redact(org) });
});

export const POST = networkRoute<Params>(
  "organisations:action",
  async ({ request, params, viewer, audit }) => {
    const body = await validateBody(request, ActionSchema);
    switch (body.action) {
      case "submit_kyc": {
        requireMemberRole(viewer, ["owner", "finance"]);
        const { action: _a, ...input } = body;
        await submitKyc(viewer, params.id, input, audit());
        return successResponse({ ok: true }, "KYC submitted for review");
      }
      case "decide_kyc":
        await decideKyc(viewer, params.id, body, audit());
        return successResponse({ ok: true }, `KYC ${body.decision}`);
      case "suspend":
        await setSuspended(viewer, params.id, body, audit());
        return successResponse({ ok: true }, body.suspended ? "Suspended" : "Reactivated");
      case "invite":
        return successResponse(await inviteMember(viewer, params.id, body, audit()), "Invitation sent");
      case "brand": {
        const { action: _a, ...input } = body;
        return successResponse({ brand: await saveBrand(viewer, params.id, input, audit()) }, "Brand saved");
      }
      case "check_domain":
        return successResponse(await checkDomain(viewer, params.id), "Domain checked");
      case "brand_policy": {
        const { action: _a, ...policy } = body;
        return successResponse({ policy: await saveBrandPolicy(viewer, policy, audit()) }, "Brand policy saved");
      }
      default:
        throw new ValidationError("Unknown action");
    }
  },
  { preset: "strict" },
);
