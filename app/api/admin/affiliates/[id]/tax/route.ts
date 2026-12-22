/**
 * POST /api/admin/affiliates/[id]/tax — verify or reject an affiliate's
 * submitted tax/KYC information (P4-2). `tax.status` must be "submitted";
 * see lib/affiliate/tax.ts.
 */

import "server-only";
import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { isValidObjectId, validateBody } from "@/lib/api/validate";
import { successResponse } from "@/lib/api/response";
import { NotFoundError } from "@/lib/api/errors";
import { Affiliate } from "@/models";
import { createAuditContext, audit } from "@/lib/audit";
import { verifyAffiliateTax, rejectAffiliateTax } from "@/lib/affiliate/tax";
import {
  notifyAffiliateTaxVerified,
  notifyAffiliateTaxRejected,
} from "@/lib/notifications/notifications";
import { afterResponse } from "@/lib/after-response";

const TaxDecisionSchema = z.object({
  action: z.enum(["verify", "reject"]),
  note: z.string().trim().max(2000).optional(),
});

export const POST = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:affiliates:tax-decide", preset: "moderate" } },
  async ({ request, session, params }) => {
    if (!isValidObjectId(params.id)) throw new NotFoundError("Affiliate");
    const { action, note } = await validateBody(request, TaxDecisionSchema);

    if (action === "verify") {
      await verifyAffiliateTax({ affiliateId: params.id, reviewerId: session.user.id });
    } else {
      await rejectAffiliateTax({ affiliateId: params.id, reviewerId: session.user.id, note: note || "" });
    }

    const affiliate = await Affiliate.findById(params.id).select("userId tax").lean();
    if (!affiliate) throw new NotFoundError("Affiliate");

    await audit(createAuditContext(request, session), {
      action: action === "verify" ? "APPROVAL" : "REJECTION",
      resource: "affiliate",
      resourceId: params.id,
      changes: {
        after: { status: affiliate.tax?.status },
        summary: `Affiliate tax info ${action === "verify" ? "verified" : "rejected"}${note ? `: ${note}` : ""}`,
      },
      metadata: note ? { note } : undefined,
    });

    afterResponse(() => {
      const decidedAt = affiliate.tax?.reviewedAt || new Date();
      if (action === "verify") {
        return notifyAffiliateTaxVerified({
          affiliateId: params.id,
          userId: String(affiliate.userId),
          decidedAt,
        });
      }
      return notifyAffiliateTaxRejected({
        affiliateId: params.id,
        userId: String(affiliate.userId),
        reason: note || "",
        decidedAt,
      });
    });

    return successResponse({ status: affiliate.tax?.status });
  },
);
