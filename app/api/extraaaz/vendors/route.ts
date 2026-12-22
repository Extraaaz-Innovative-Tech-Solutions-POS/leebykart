import * as z from "zod";
import { Types } from "mongoose";
import { NotFoundError } from "@/lib/api/errors";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { requireActive, requireMemberRole } from "@/lib/extraaaz/access";
import {
  approveVendorKyc,
  attachVendor,
  listNetworkVendors,
  setVendorSuspended,
  submitVendorKyc,
} from "@/lib/extraaaz/organisations";
import { networkAudit } from "@/lib/extraaaz/audit";
import { networkRoute, searchParam } from "@/lib/extraaaz/route";
import { Vendor } from "@/models/vendor.model";

const ActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("attach"),
    /** The vendor's id, or its store slug for an organisation that cannot list every vendor. */
    vendor: z.string().trim().min(1),
    kind: z.enum(["seller", "supplier"]),
    organisationId: z.string().optional(),
  }),
  z.object({
    action: z.literal("suspend"),
    vendorId: z.string().min(1),
    suspended: z.boolean(),
    reason: z.string().trim().max(500).optional(),
  }),
  z.object({
    action: z.literal("submit_kyc"),
    gstin: z.string().trim().optional(),
    pan: z.string().trim(),
    ifsc: z.string().trim(),
    accountName: z.string().trim().min(2).max(160),
    accountNumber: z.string().trim().regex(/^\d{9,18}$/, "Account number is 9 to 18 digits"),
    agreementUrl: z.string().trim().url(),
  }),
  z.object({ action: z.literal("decide_kyc"), vendorId: z.string().min(1), approve: z.boolean() }),
  z.object({
    action: z.literal("profile"),
    storeName: z.string().trim().min(2).max(100),
    description: z.string().trim().max(1000).optional(),
    logo: z.union([z.string().trim().url(), z.literal("")]).optional(),
  }),
]);

export const GET = networkRoute("vendors:list", async ({ request, viewer }) => {
  if (searchParam(request, "me") && viewer.scope.level === "vendor") {
    const vendor = await Vendor.findById(viewer.scope.vendorId).select("storeName slug description logo").lean();
    return successResponse({ vendor });
  }
  if (searchParam(request, "candidates") && viewer.scope.level === "platform") {
    const candidates = await Vendor.find({ "network.kind": { $exists: false } })
      .select("_id storeName slug status")
      .sort({ storeName: 1 })
      .limit(300)
      .lean();
    return successResponse({ vendors: candidates });
  }
  const kind = searchParam(request, "kind");
  const vendors = await listNetworkVendors(
    viewer,
    kind === "seller" || kind === "supplier" ? kind : undefined,
  );
  return successResponse({ vendors });
});

export const POST = networkRoute(
  "vendors:action",
  async ({ request, viewer, audit }) => {
    requireActive(viewer);
    requireMemberRole(viewer, ["owner"]);
    const body = await validateBody(request, ActionSchema);
    if (body.action === "submit_kyc") {
      const { action: _a, ...input } = body;
      await submitVendorKyc(viewer, input, audit());
      return successResponse({ ok: true }, "KYC submitted for review");
    }
    if (body.action === "profile") {
      const scope = viewer.scope;
      if (scope.level !== "vendor") throw new NotFoundError("Vendor");
      const before = await Vendor.findById(scope.vendorId).select("storeName description logo").lean<{ storeName: string; description?: string; logo?: string }>();
      if (!before) throw new NotFoundError("Vendor");
      const after = { storeName: body.storeName, description: body.description ?? before.description ?? "", logo: body.logo ?? before.logo ?? "" };
      await Vendor.updateOne({ _id: scope.vendorId }, { $set: after });
      await networkAudit(audit(), {
        action: "UPDATE",
        resource: "vendor",
        resourceId: scope.vendorId,
        resourceName: body.storeName,
        summary: "Seller brand updated",
        before: { storeName: before.storeName, description: before.description, logo: before.logo },
        after,
      });
      return successResponse({ ok: true }, "Brand saved");
    }
    if (body.action === "decide_kyc") {
      await approveVendorKyc(viewer, body.vendorId, body.approve, audit());
      return successResponse({ ok: true }, body.approve ? "KYC approved" : "KYC rejected");
    }
    if (body.action === "attach") {
      const found = Types.ObjectId.isValid(body.vendor)
        ? await Vendor.findById(body.vendor).select("_id").lean<{ _id: Types.ObjectId }>()
        : await Vendor.findOne({ slug: body.vendor.toLowerCase() }).select("_id").lean<{ _id: Types.ObjectId }>();
      if (!found) throw new NotFoundError("Vendor");
      await attachVendor(viewer, { vendorId: String(found._id), kind: body.kind, organisationId: body.organisationId }, audit());
      return successResponse({ ok: true }, "Vendor added to the network");
    }
    await setVendorSuspended(viewer, body.vendorId, body, audit());
    return successResponse({ ok: true }, body.suspended ? "Vendor suspended" : "Vendor reactivated");
  },
  { preset: "strict" },
);
