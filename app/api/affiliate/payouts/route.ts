import { Types } from "mongoose";
import { withApi } from "@/lib/api/handler";
import { paginatedResponse } from "@/lib/api/response";
import { parsePageLimit } from "@/lib/api/list-query";
import { connectDB } from "@/lib/db";
import { Affiliate } from "@/models";
import { AffiliatePayout } from "@/models/affiliate-payout.model";

/** The caller's own payout history — never another affiliate's, and never a buyer's details. */
export const GET = withApi({ auth: "user" }, async ({ request, session }) => {
  await connectDB();
  const affiliate = (await Affiliate.findOne({ userId: session.user.id }).select("_id").lean()) as { _id: Types.ObjectId } | null;
  if (!affiliate) return paginatedResponse([], 1, 20, 0);

  const { searchParams } = new URL(request.url);
  const { page, limit } = parsePageLimit(searchParams, { defaultLimit: 20, maxLimit: 50 });

  const [items, total] = await Promise.all([
    AffiliatePayout.find({ affiliateId: affiliate._id })
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .select("currency amount bonusAmount gross negativeRecovered method status paidAt periodEnd createdAt")
      .lean(),
    AffiliatePayout.countDocuments({ affiliateId: affiliate._id }),
  ]);

  return paginatedResponse(items, page, limit, total);
});
