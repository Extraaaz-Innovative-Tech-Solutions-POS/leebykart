import "server-only";
import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { isValidObjectId, validateBody } from "@/lib/api/validate";
import { successResponse } from "@/lib/api/response";
import { NotFoundError } from "@/lib/api/errors";
import {
  disableAffiliateCampaignCode,
  renameAffiliateCampaignCode,
  requireApprovedAffiliate,
} from "@/lib/affiliate/codes";
import { affiliateShareLink } from "@/lib/affiliate/links";

const RenameCampaignCodeSchema = z.object({
  label: z.string().trim().min(1).max(80),
});

function respond(code: { _id: unknown; code: string; label?: string; status: string }) {
  return successResponse({
    id: String(code._id),
    code: code.code,
    label: code.label,
    status: code.status,
    shareLink: affiliateShareLink(code.code),
  });
}

/** PATCH /api/affiliate/codes/[id] — rename a campaign code (never the main code). */
export const PATCH = withApi<{ id: string }>(
  { auth: "user", rateLimit: { action: "affiliate:codes:update", preset: "moderate" } },
  async ({ request, session, params }) => {
    if (!isValidObjectId(params.id)) throw new NotFoundError("Tracking code");
    const affiliate = await requireApprovedAffiliate(session.user.id);
    const { label } = await validateBody(request, RenameCampaignCodeSchema);
    const code = await renameAffiliateCampaignCode({
      affiliateId: affiliate._id,
      trackingCodeId: params.id,
      label,
    });
    return respond(code);
  },
);

/** DELETE /api/affiliate/codes/[id] — disable a campaign code (never the main code). */
export const DELETE = withApi<{ id: string }>(
  { auth: "user", rateLimit: { action: "affiliate:codes:update", preset: "moderate" } },
  async ({ session, params }) => {
    if (!isValidObjectId(params.id)) throw new NotFoundError("Tracking code");
    const affiliate = await requireApprovedAffiliate(session.user.id);
    const code = await disableAffiliateCampaignCode({
      affiliateId: affiliate._id,
      trackingCodeId: params.id,
    });
    return respond(code);
  },
);
