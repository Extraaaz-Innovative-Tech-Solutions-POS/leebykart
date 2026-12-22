import { AffiliateMe, type AffiliateAudienceRange } from "@/contracts/mobile/shop/v1/affiliate";
import { decodeAffiliateChannel } from "@/lib/affiliate/applications";
import { getAffiliateCoupon } from "@/lib/affiliate/affiliate-coupons";
import { listAffiliateCodes, MAX_AFFILIATE_CAMPAIGN_CODES } from "@/lib/affiliate/codes";
import { getAffiliateCommissionTotalsByAffiliate } from "@/lib/affiliate/commission-stats";
import { affiliateShareLink } from "@/lib/affiliate/links";
import { getAffiliateSettings } from "@/lib/affiliate/settings";
import { defineRoute } from "@/lib/api-core/registry";
import { connectDB } from "@/lib/db";
import { getStoreCurrency } from "@/lib/intl/server-currency";
import { Affiliate } from "@/models";
import { toMoney } from "../money";

/**
 * GET /affiliate/me: the caller's own affiliate state, codes, links and
 * running totals — the website's `/api/affiliate/me` and
 * `/api/affiliate/dashboard`, merged into the one read the app needs.
 * Scoped to `session.user.id` throughout; there is no path parameter an
 * affiliate could use to read someone else's.
 */
export const affiliateMeRoute = defineRoute({
  id: "affiliate.me",
  method: "GET",
  path: "/affiliate/me",
  auth: "user",
  cache: { kind: "private" },
  etag: true,
  output: AffiliateMe,
  handler: async ({ session }) => {
    await connectDB();
    const [settings, affiliate] = await Promise.all([
      getAffiliateSettings(),
      Affiliate.findOne({ userId: session.user.id }).lean(),
    ]);

    if (!affiliate) {
      return {
        status: "none" as const,
        programOpen: settings.enabled && settings.applicationsOpen,
        codes: [],
        maxCampaignCodes: MAX_AFFILIATE_CAMPAIGN_CODES,
      };
    }

    const affiliateId = String(affiliate._id);
    const [codes, coupon, totals, currency] = await Promise.all([
      listAffiliateCodes(affiliate._id),
      settings.affiliateCoupon.enabled ? getAffiliateCoupon(affiliate._id) : Promise.resolve(null),
      getAffiliateCommissionTotalsByAffiliate([affiliateId]),
      getStoreCurrency(),
    ]);
    const amounts = totals.get(affiliateId) ?? { pending: 0, approved: 0, paid: 0 };

    return {
      status: affiliate.status,
      programOpen: settings.enabled && settings.applicationsOpen,
      affiliate: {
        id: affiliateId,
        group: affiliate.group,
        channels: (affiliate.application?.channels || []).map(decodeAffiliateChannel),
        ...(affiliate.application?.audienceRange
          ? { audienceRange: affiliate.application.audienceRange as AffiliateAudienceRange }
          : {}),
        ...(affiliate.application?.country ? { country: affiliate.application.country } : {}),
        ...(affiliate.status === "rejected" && affiliate.review?.note
          ? { reviewNote: affiliate.review.note }
          : {}),
        createdAt: affiliate.createdAt.toISOString(),
      },
      codes: codes.map((code) => ({
        id: String(code._id),
        code: code.code,
        ...(code.label ? { label: code.label } : {}),
        status: code.status,
        shareLink: affiliateShareLink(code.code),
        isMain: code.isMain ?? false,
        createdAt: code.createdAt?.toISOString(),
      })),
      maxCampaignCodes: MAX_AFFILIATE_CAMPAIGN_CODES,
      ...(coupon ? { coupon: { code: coupon.code, percent: coupon.percent, status: coupon.status } } : {}),
      totals: {
        pending: toMoney(amounts.pending, currency),
        approved: toMoney(amounts.approved, currency),
        paid: toMoney(amounts.paid, currency),
      },
    };
  },
});
