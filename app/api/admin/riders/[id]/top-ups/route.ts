import { Types } from "mongoose";
import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { NotFoundError } from "@/lib/api/errors";
import { validateBody } from "@/lib/api/validate";
import { createAuditContext } from "@/lib/audit";
import { connectDB } from "@/lib/db";
import { mutationKey } from "@/lib/finance/operations";
import { recordAdminTopUp } from "@/lib/delivery/top-ups";
import { getRiderWallet } from "@/lib/delivery/wallet";
import { RiderTopUp } from "@/models/rider-top-up.model";
import { RiderProfile } from "@/models/rider-profile.model";
import { getSettings } from "@/models/settings.model";

const Body = z.object({
  amount: z.number().positive(),
  method: z.enum(["bank_transfer", "cash", "other"]),
  reference: z.string().trim().max(200).optional(),
  note: z.string().trim().max(1000).optional(),
});

/** GET /api/admin/riders/[id]/top-ups: a rider's latest top-ups, online and recorded. */
export const GET = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:riders:top-ups:list" } },
  async ({ params }) => {
    if (!Types.ObjectId.isValid(params.id)) throw new NotFoundError("Rider");
    await connectDB();
    const items = await RiderTopUp.find({ riderId: params.id })
      .populate("recordedBy", "name")
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
    return successResponse({ items });
  },
);

/**
 * POST /api/admin/riders/[id]/top-ups: record money received another way (a
 * bank transfer, cash at an office): the same entry as an online top-up, with
 * who recorded it, its method and reference. It pays off cash held first and
 * credits the rest. Send an `Idempotency-Key`: a retry returns the first.
 */
export const POST = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:riders:top-ups:record" }, demo: "block-mutations" },
  async ({ request, params, session }) => {
    if (!Types.ObjectId.isValid(params.id)) throw new NotFoundError("Rider");
    const body = await validateBody(request, Body);
    await connectDB();
    const [profile, wallet, settings] = await Promise.all([
      RiderProfile.findOne({ userId: params.id }).select("_id").lean(),
      getRiderWallet(params.id),
      getSettings(),
    ]);
    if (!profile) throw new NotFoundError("Rider");
    const { topUp, credited } = await recordAdminTopUp({
      riderId: params.id,
      ...body,
      currency: wallet.currency || settings.general.defaultCurrency,
      by: session.user.id,
      audit: createAuditContext(request, session),
      requestKey: mutationKey(request),
    });
    return successResponse({ topUp, credited }, "Top-up recorded", 201);
  },
);
