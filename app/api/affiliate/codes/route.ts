import "server-only";
import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { validateBody } from "@/lib/api/validate";
import { successResponse } from "@/lib/api/response";
import {
  createAffiliateCampaignCode,
  requireApprovedAffiliate,
} from "@/lib/affiliate/codes";
import { affiliateShareLink } from "@/lib/affiliate/links";

const CreateCampaignCodeSchema = z.object({
  label: z.string().trim().min(1).max(80),
});

/** POST /api/affiliate/codes — a new campaign code, refused past the 5-code cap. */
export const POST = withApi(
  { auth: "user", rateLimit: { action: "affiliate:codes:create", preset: "moderate" } },
  async ({ request, session }) => {
    const affiliate = await requireApprovedAffiliate(session.user.id);
    const { label } = await validateBody(request, CreateCampaignCodeSchema);

    const code = await createAffiliateCampaignCode({
      affiliateId: affiliate._id,
      ownerUserId: affiliate.userId,
      label,
      nameSeed: label,
    });

    return successResponse(
      {
        id: String(code._id),
        code: code.code,
        label: code.label,
        status: code.status,
        shareLink: affiliateShareLink(code.code),
      },
      "Campaign code created",
      201,
    );
  },
);
