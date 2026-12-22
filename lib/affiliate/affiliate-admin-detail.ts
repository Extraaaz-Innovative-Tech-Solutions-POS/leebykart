import "server-only";
import { Affiliate, AffiliateClick, Order, TrackingCode, User } from "@/models";
import type {
  AffiliateGroup,
  AffiliateStatus,
  AffiliateTaxFormType,
  AffiliateTaxStatus,
} from "@/models/affiliate.model";
import { connectDB } from "@/lib/db";
import { decodeAffiliateChannel } from "@/lib/affiliate/applications";
import { AFFILIATE_COUNTED_ORDER_MATCH } from "@/lib/affiliate/counted-orders";
import { getAffiliateCoupon, type AffiliateCouponView } from "@/lib/affiliate/affiliate-coupons";
import {
  computeAffiliateCouponLeakSignal,
  type AffiliateCouponLeakSignal,
} from "@/lib/affiliate/coupon-leak";
import { getAffiliateCommissionTotalsByAffiliate } from "./commission-stats";

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

/** Shows only what a reviewer needs to recognize an account, never a usable credential. */
function maskValue(value: string): string {
  if (!value) return value;
  if (value.includes("@")) {
    const [user, domain] = value.split("@");
    return `${user.slice(0, 1)}***@${domain}`;
  }
  if (value.length <= 4) return "••••";
  return `${"•".repeat(value.length - 4)}${value.slice(-4)}`;
}

/** The details that move money: an account or wallet number. */
const SECRET_PAYOUT_FIELDS = new Set(["accountNumber", "account", "number"]);

/**
 * The numbers masked, the rest as entered — the payout's "Send to" block's
 * own split. Masking the name and the bank too left "••••••asan" and
 * "•••••Bank", which told a reviewer nothing.
 */
function maskPayoutDetails(details: unknown): Record<string, string> {
  if (!details || typeof details !== "object") return {};
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(details as Record<string, unknown>)) {
    if (typeof value === "string" && value.trim()) {
      result[key] = SECRET_PAYOUT_FIELDS.has(key) ? maskValue(value) : value;
    }
  }
  return result;
}

export interface AdminAffiliateDetail {
  _id: string;
  userId: string;
  name: string;
  email: string;
  status: AffiliateStatus;
  group: AffiliateGroup;
  customRate: number | null;
  application: {
    website?: string;
    channels: { type: string; url: string }[];
    plan?: string;
    country?: string;
    acceptedAt?: string;
  };
  review: { note?: string; at?: string };
  payout: {
    method?: string;
    currency?: string;
    maskedDetails: Record<string, string>;
  };
  tax: {
    status: AffiliateTaxStatus;
    formType?: AffiliateTaxFormType;
    country?: string;
    legalName?: string;
    taxId?: string;
    documentKey?: string;
    submittedAt?: string;
    reviewedAt?: string;
    note?: string;
  };
  kycVerifiedAt?: string;
  codes: { _id: string; code: string; label?: string; status: string; createdAt: string }[];
  coupon: AffiliateCouponView | null;
  couponLeak: AffiliateCouponLeakSignal | null;
  numbers: {
    clicks30d: number;
    orders: number;
    pending: number;
    approved: number;
    paid: number;
  };
  joinedAt: string;
}

export async function fetchAdminAffiliateDetail(id: string): Promise<AdminAffiliateDetail | null> {
  await connectDB();
  const affiliate = await Affiliate.findById(id).lean();
  if (!affiliate) return null;

  const [user, codes, totals, coupon, couponLeak] = await Promise.all([
    User.findById(affiliate.userId).select("name email").lean(),
    TrackingCode.find({ affiliateId: affiliate._id, program: "affiliate" })
      .sort({ createdAt: 1 })
      .lean(),
    getAffiliateCommissionTotalsByAffiliate([String(affiliate._id)]),
    getAffiliateCoupon(affiliate._id),
    computeAffiliateCouponLeakSignal(affiliate._id),
  ]);

  const codeIds = codes.map((code) => code._id);
  const [clicks30d, orderCount] = await Promise.all([
    codeIds.length
      ? AffiliateClick.countDocuments({
          trackingCodeId: { $in: codeIds },
          createdAt: { $gte: new Date(Date.now() - THIRTY_DAYS_MS) },
          isBot: { $ne: true },
        })
      : 0,
    Order.countDocuments({ "attribution.affiliateId": affiliate._id, ...AFFILIATE_COUNTED_ORDER_MATCH }),
  ]);

  const commissionTotals = totals.get(String(affiliate._id)) ?? {
    pending: 0,
    approved: 0,
    paid: 0,
  };

  return {
    _id: String(affiliate._id),
    userId: String(affiliate.userId),
    name: user?.name ?? "",
    email: user?.email ?? "",
    status: affiliate.status,
    group: affiliate.group,
    customRate: affiliate.customRate ?? null,
    application: {
      website: affiliate.application?.website,
      channels: (affiliate.application?.channels ?? []).map(decodeAffiliateChannel),
      plan: affiliate.application?.plan,
      country: affiliate.application?.country,
      acceptedAt: affiliate.application?.acceptedAt
        ? new Date(affiliate.application.acceptedAt).toISOString()
        : undefined,
    },
    review: {
      note: affiliate.review?.note,
      at: affiliate.review?.at ? new Date(affiliate.review.at).toISOString() : undefined,
    },
    payout: {
      method: affiliate.payout?.method,
      currency: affiliate.payout?.currency,
      maskedDetails: maskPayoutDetails(affiliate.payout?.details),
    },
    tax: {
      status: affiliate.tax?.status ?? "not_submitted",
      formType: affiliate.tax?.formType,
      country: affiliate.tax?.country,
      legalName: affiliate.tax?.legalName,
      taxId: affiliate.tax?.taxId ? maskValue(affiliate.tax.taxId) : undefined,
      documentKey: affiliate.tax?.documentKey,
      submittedAt: affiliate.tax?.submittedAt
        ? new Date(affiliate.tax.submittedAt).toISOString()
        : undefined,
      reviewedAt: affiliate.tax?.reviewedAt
        ? new Date(affiliate.tax.reviewedAt).toISOString()
        : undefined,
      note: affiliate.tax?.note,
    },
    kycVerifiedAt: affiliate.kycVerifiedAt
      ? new Date(affiliate.kycVerifiedAt).toISOString()
      : undefined,
    codes: codes.map((code) => ({
      _id: String(code._id),
      code: code.code,
      label: code.label,
      status: code.status,
      createdAt: new Date(code.createdAt).toISOString(),
    })),
    coupon,
    couponLeak: couponLeak.couponOrders > 0 ? couponLeak : null,
    numbers: {
      clicks30d,
      orders: orderCount,
      pending: commissionTotals.pending,
      approved: commissionTotals.approved,
      paid: commissionTotals.paid,
    },
    joinedAt: new Date(affiliate.createdAt).toISOString(),
  };
}
