import type { AffiliateDecision, AffiliateDetail, AffiliateListItem } from "@/contracts/mobile/biz/v1/affiliates";
import { MobileApiError } from "@/lib/api-core/errors";
import { toMoney } from "@/lib/api-core/shop/money";
import type { AdminAffiliateDetail } from "@/lib/affiliate/affiliate-admin-detail";
import type { AdminAffiliateListItem } from "@/lib/affiliate/affiliate-admin-list";
import { getAffiliateSettings } from "@/lib/affiliate/settings";
import { readStoreCurrency } from "@/lib/intl/server-currency";

type Currency = Awaited<ReturnType<typeof readStoreCurrency>>;

/** A store that does not run the program has no affiliates to show: 404, as `Config.features.affiliates` says. */
export async function requireAffiliateProgram(): Promise<void> {
  if (!(await getAffiliateSettings()).enabled) {
    throw new MobileApiError(404, "NOT_FOUND", "This store does not run an affiliate program.");
  }
}

/** The decisions that start from each status (lib/affiliate/decisions.ts); banning stays on the website, lifting a ban does not. */
const DECISIONS_FROM: Record<string, AffiliateDecision[]> = {
  pending: ["approve", "reject"],
  approved: ["suspend"],
  suspended: ["reinstate"],
  banned: ["reinstate"],
};

export function decisionsFor(status: string, mayDecide: boolean): AffiliateDecision[] {
  return mayDecide ? (DECISIONS_FROM[status] ?? []) : [];
}

const optional = (value: string | null | undefined) => (value ? value : undefined);

function totalsOf(numbers: { pending: number; approved: number; paid: number }, currency: Currency) {
  return {
    pending: toMoney(numbers.pending, currency),
    approved: toMoney(numbers.approved, currency),
    paid: toMoney(numbers.paid, currency),
  };
}

export function toAffiliateListItem(item: AdminAffiliateListItem, currency: Currency): AffiliateListItem {
  return {
    id: item._id,
    name: item.name,
    email: optional(item.email),
    status: item.status,
    code: optional(item.code),
    orders: item.orders,
    totals: totalsOf(item, currency),
    joinedAt: item.joinedAt,
  };
}

/**
 * One affiliate, as the website's admin detail reads them
 * (`fetchAdminAffiliateDetail`), less what the app has no screen for: the
 * masked payout details, the tax record and the coupon-leak signal.
 */
export function toAffiliateDetail(
  detail: AdminAffiliateDetail,
  currency: Currency,
  mayDecide: boolean,
): AffiliateDetail {
  return {
    id: detail._id,
    name: detail.name,
    email: optional(detail.email),
    status: detail.status,
    group: detail.group,
    ...(detail.customRate !== null ? { customRate: detail.customRate } : {}),
    application: {
      channels: detail.application.channels,
      plan: optional(detail.application.plan),
      country: optional(detail.application.country),
      acceptedAt: optional(detail.application.acceptedAt),
    },
    review: { note: optional(detail.review.note), at: optional(detail.review.at) },
    codes: detail.codes.map((code) => ({
      id: code._id,
      code: code.code,
      label: optional(code.label),
      status: code.status,
      createdAt: code.createdAt,
    })),
    ...(detail.coupon
      ? {
          coupon: {
            code: detail.coupon.code,
            percent: detail.coupon.percent,
            status: detail.coupon.status,
          },
        }
      : {}),
    clicks30d: detail.numbers.clicks30d,
    orders: detail.numbers.orders,
    totals: totalsOf(detail.numbers, currency),
    joinedAt: detail.joinedAt,
    decisions: decisionsFor(detail.status, mayDecide),
  };
}

export async function storeCurrency(): Promise<Currency> {
  return readStoreCurrency();
}
