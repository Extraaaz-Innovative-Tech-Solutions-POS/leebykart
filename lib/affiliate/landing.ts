import "server-only";
import { Types } from "mongoose";
import { Affiliate, AFFILIATE_STATUS, Order, User } from "@/models";
import type { AffiliateStatus } from "@/models/affiliate.model";
import { connectDB } from "@/lib/db";
import { AFFILIATE_COUNTED_ORDER_MATCH } from "@/lib/affiliate/counted-orders";
import { getAffiliateCommissionTotalsByAffiliate } from "@/lib/affiliate/commission-stats";
import type { AffiliateSpotlightSettings } from "@/lib/affiliate/settings-defaults";

/** Bundled pictures the `/affiliate` page uses while the admin has set none. */
export const DEFAULT_AFFILIATE_HERO_IMAGE = "/images/affiliate/hero.jpg";
export const DEFAULT_AFFILIATE_VIDEO_IMAGE = "/images/affiliate/video.jpg";

export interface AffiliateSpotlight {
  name: string;
  role: string;
  quote: string;
  image: string;
  /** Present only while the admin shows the numbers. */
  stats: { orders: number; earned: number; sinceYear: number } | null;
}

/**
 * The top affiliate the landing page shows, or null when there is nothing to
 * show: the spotlight is off, has no quote, or its affiliate is gone or no
 * longer approved (a suspended or banned affiliate is never held up as the
 * example, whatever the settings still say).
 */
export async function getAffiliateSpotlight(
  spotlight: AffiliateSpotlightSettings,
): Promise<AffiliateSpotlight | null> {
  if (!spotlight.enabled || !spotlight.quote || !Types.ObjectId.isValid(spotlight.affiliateId)) {
    return null;
  }
  await connectDB();
  const affiliate = await Affiliate.findById(spotlight.affiliateId)
    .select("userId status createdAt review")
    .lean<{
      _id: Types.ObjectId;
      userId: Types.ObjectId;
      status: AffiliateStatus;
      createdAt?: Date;
      review?: { at?: Date };
    } | null>();
  if (!affiliate || affiliate.status !== AFFILIATE_STATUS.APPROVED) return null;

  const user = await User.findById(affiliate.userId)
    .select("name image")
    .lean<{ name?: string; image?: string } | null>();
  const name = spotlight.name || user?.name?.trim() || "";
  if (!name) return null;

  let stats: AffiliateSpotlight["stats"] = null;
  if (spotlight.showStats) {
    const id = String(affiliate._id);
    const [orders, totals] = await Promise.all([
      Order.countDocuments({ "attribution.affiliateId": affiliate._id, ...AFFILIATE_COUNTED_ORDER_MATCH }),
      getAffiliateCommissionTotalsByAffiliate([id]),
    ]);
    const bucket = totals.get(id);
    const since = affiliate.review?.at ?? affiliate.createdAt;
    stats = {
      orders,
      earned: (bucket?.approved ?? 0) + (bucket?.paid ?? 0),
      sinceYear: since ? new Date(since).getFullYear() : new Date().getFullYear(),
    };
  }

  return {
    name,
    role: spotlight.role,
    quote: spotlight.quote,
    image: typeof user?.image === "string" ? user.image : "",
    stats,
  };
}

/** The signed-in visitor's own affiliate status, or null when they never applied. */
export async function getViewerAffiliateStatus(userId: string): Promise<AffiliateStatus | null> {
  if (!Types.ObjectId.isValid(userId)) return null;
  await connectDB();
  const doc = await Affiliate.findOne({ userId: new Types.ObjectId(userId) })
    .select("status")
    .lean<{ status: AffiliateStatus } | null>();
  return doc?.status ?? null;
}
