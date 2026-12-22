import "server-only";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { Affiliate } from "@/models";
import { getAffiliateSettings } from "@/lib/affiliate/settings";
import { listAffiliateCodes, MAX_AFFILIATE_CAMPAIGN_CODES } from "@/lib/affiliate/codes";
import { affiliateShareLink } from "@/lib/affiliate/links";
import { getAffiliateCodeStats } from "@/lib/affiliate/code-stats";
import { getStoreCurrency } from "@/lib/intl/server-currency";
import { activePendingPayoutChange, type AffiliatePayoutRecord } from "@/lib/affiliate/payout-details";
import { decodeAffiliateChannel, AFFILIATE_REAPPLY_COOLDOWN_MS } from "@/lib/affiliate/applications";
import { getAffiliateCoupon } from "@/lib/affiliate/affiliate-coupons";

/**
 * The facts strip on the apply form and the approved page's header read
 * these — real program settings, never invented copy. All store-wide policy,
 * nothing about any one affiliate.
 */
function publicAffiliateFacts(settings: Awaited<ReturnType<typeof getAffiliateSettings>>) {
  return {
    platformRate: settings.platformRate,
    attributionWindowDays: settings.attributionWindowDays,
    payoutMethods: settings.payoutMethods,
    minPayoutByCurrency: settings.minPayoutByCurrency,
    payoutDayOfMonth: settings.payoutDayOfMonth,
    creditBonusPercent: settings.creditBonusPercent,
  };
}

/**
 * GET /api/affiliate/me — the caller's own affiliate state, codes and
 * links. Never anyone else's: every read is scoped to `session.user.id`.
 */
export const GET = withApi(
  { auth: "user" },
  async ({ session }) => {
    const [affiliateSettings, affiliate] = await Promise.all([
      getAffiliateSettings(),
      Affiliate.findOne({ userId: session.user.id }).lean(),
    ]);

    if (!affiliate) {
      return successResponse({
        status: "none" as const,
        programOpen: affiliateSettings.enabled && affiliateSettings.applicationsOpen,
        requireTaxInfo: affiliateSettings.requireTaxInfo,
        settings: publicAffiliateFacts(affiliateSettings),
      });
    }

    const [codes, coupon, storeCurrency] = await Promise.all([
      listAffiliateCodes(affiliate._id),
      getAffiliateCoupon(affiliate._id),
      getStoreCurrency(),
    ]);
    const mainCodeDoc = codes.find((code) => code.isMain);
    const campaignCodeDocs = codes.filter((code) => !code.isMain);
    // Only the approved page shows per-code numbers, and only for codes there are.
    const codeStats =
      affiliate.status === "approved" && campaignCodeDocs.length > 0
        ? await getAffiliateCodeStats(
            affiliate._id,
            campaignCodeDocs.map((code) => code._id),
          )
        : null;
    const reviewedAt = affiliate.review?.at ? new Date(affiliate.review.at) : null;
    const retryAt =
      affiliate.status === "rejected" && reviewedAt
        ? new Date(reviewedAt.getTime() + AFFILIATE_REAPPLY_COOLDOWN_MS).toISOString()
        : null;

    return successResponse({
      status: affiliate.status as string,
      programOpen: affiliateSettings.enabled && affiliateSettings.applicationsOpen,
      requireTaxInfo: affiliateSettings.requireTaxInfo,
      settings: publicAffiliateFacts(affiliateSettings),
      // Commissions and payouts are in this currency; the page reads the
      // minimum payout and the payout currency's default against it.
      storeCurrency: storeCurrency.code,
      affiliate: {
        id: String(affiliate._id),
        group: affiliate.group,
        customRate: affiliate.customRate ?? null,
        application: {
          channels: (affiliate.application?.channels || []).map(decodeAffiliateChannel),
          audienceRange: affiliate.application?.audienceRange,
          plan: affiliate.application?.plan,
          country: affiliate.application?.country,
          termsVersion: affiliate.application?.termsVersion,
          acceptedAt: affiliate.application?.acceptedAt,
        },
        payout: {
          method: affiliate.payout?.method ?? null,
          currency: affiliate.payout?.currency ?? null,
          // A change whose emailed link is still open: the page asks for the
          // confirmation instead of for a method.
          pending: Boolean(activePendingPayoutChange(affiliate.payout as AffiliatePayoutRecord | undefined)),
        },
        review: {
          note: affiliate.review?.note,
          at: affiliate.review?.at,
          retryAt,
        },
        tax: {
          status: affiliate.tax?.status ?? "not_submitted",
          country: affiliate.tax?.country,
          legalName: affiliate.tax?.legalName,
          formType: affiliate.tax?.formType,
          taxId: affiliate.tax?.taxId,
          hasDocument: Boolean(affiliate.tax?.documentKey),
          submittedAt: affiliate.tax?.submittedAt,
          reviewedAt: affiliate.tax?.reviewedAt,
          note: affiliate.tax?.note,
        },
        createdAt: affiliate.createdAt,
      },
      mainCode: mainCodeDoc
        ? {
            id: String(mainCodeDoc._id),
            code: mainCodeDoc.code,
            status: mainCodeDoc.status,
            shareLink: affiliateShareLink(mainCodeDoc.code),
          }
        : null,
      campaignCodes: campaignCodeDocs.map((code) => ({
        id: String(code._id),
        code: code.code,
        label: code.label,
        status: code.status,
        shareLink: affiliateShareLink(code.code),
        createdAt: code.createdAt,
        stats: codeStats?.get(String(code._id)) ?? { clicks: 0, orders: 0 },
      })),
      maxCampaignCodes: MAX_AFFILIATE_CAMPAIGN_CODES,
      coupon,
      affiliateCoupon: {
        enabled: affiliateSettings.affiliateCoupon.enabled,
        percent: affiliateSettings.affiliateCoupon.percent,
      },
    });
  },
);
