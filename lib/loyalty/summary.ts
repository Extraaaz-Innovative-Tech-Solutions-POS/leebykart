import "server-only";
import { CustomerProfile } from "@/models";
import { getSettings } from "@/models/settings.model";
import type { LoyaltyTier } from "@/types";
import { isLoyaltyOn, normalizeSpendPerPoint } from "@/lib/customers/loyalty";
import { loyaltyHistory, type LoyaltyHistoryRow } from "@/lib/loyalty/history";
import { pendingOrderPoints, type PendingOrderPoints } from "@/lib/loyalty/pending-orders";
import { redeemPolicy, type RedeemPolicy } from "@/lib/loyalty/redeem";
import { spendablePoints } from "@/lib/loyalty/redemption";
import { upcomingExpiries, type UpcomingExpiry } from "@/lib/loyalty/expiry";
import { loyaltyExpiryPolicy } from "@/lib/loyalty/expiry-rules";
import {
  loyaltyTierRules,
  tierBonusPercent,
  tierProgress,
  type LoyaltyTierProgress,
  type LoyaltyTierRules,
} from "@/lib/loyalty/tier-rules";

/**
 * A customer's own view of their points: what they can spend, what is waiting,
 * what the store lets points pay for, and what moved them lately.
 *
 * `available` is what the checkout will let them spend (`spendablePoints`), so
 * the page and the checkout cannot disagree about it.
 *
 * `balances.tierPoints` is what decides the tier: the points earned within the
 * tier window, not every point ever earned (`lifetime`).
 */
export interface CustomerLoyaltyView {
  /** Whether the store runs the programme (`isLoyaltyOn`); everything else is empty when it does not. */
  enabled: boolean;
  /** The store currency, which a point's value is in. */
  currency: string;
  balances: {
    available: number;
    pending: number;
    tierPoints: number;
    /** Every point earned, net of the ones taken back: a statistic, no more. */
    lifetime: number;
    /** Points owed after a refund took back points already spent. */
    debt: number;
    tier: LoyaltyTier;
  };
  /** Where the customer stands on the tier ladder, and what the ladder asks and pays. */
  tier: LoyaltyTierProgress & {
    windowMonths: number;
    thresholds: LoyaltyTierRules["thresholds"];
    /** Extra points the customer's own tier earns on an order, in percent. */
    bonusPercent: number;
    /** What each tier earns extra, so the ladder can be shown whole. */
    bonusByTier: LoyaltyTierRules["bonusPercent"];
  };
  /** Whether points end, and what is about to. Empty while the store's expiry is off. */
  expiry: { enabled: boolean; days: number; upcoming: UpcomingExpiry[] };
  rules: RedeemPolicy & { spendPerPoint: number };
  /**
   * The orders whose points are still waiting, and why — soonest first, the
   * first few of them. Empty when none are, and when the caller asked for
   * balances alone (`history: 0`).
   */
  waitingOrders: { orders: PendingOrderPoints[]; more: number };
  history: Array<Omit<LoyaltyHistoryRow, "note">>;
}

export async function customerLoyaltyView(
  userId: string,
  /** How many history rows to read; 0 when the caller wants the balances alone. */
  options: { history?: number } = {},
): Promise<CustomerLoyaltyView> {
  const settings = await getSettings();
  const currency = String(settings.general?.defaultCurrency || "USD").toUpperCase();
  const policy = redeemPolicy(settings.orders);
  const rules = {
    ...policy,
    spendPerPoint: normalizeSpendPerPoint(settings.orders?.loyaltySpendPerPoint),
  };
  const tierRules = loyaltyTierRules(settings.orders);
  const expiryPolicy = loyaltyExpiryPolicy(settings.orders);
  const tierOf = (points: number): CustomerLoyaltyView["tier"] => {
    const progress = tierProgress(points, tierRules);
    return {
      ...progress,
      windowMonths: tierRules.windowMonths,
      thresholds: tierRules.thresholds,
      bonusPercent: tierBonusPercent(progress.tier, tierRules),
      bonusByTier: tierRules.bonusPercent,
    };
  };
  const empty: CustomerLoyaltyView = {
    enabled: isLoyaltyOn(settings.orders),
    currency,
    balances: { available: 0, pending: 0, tierPoints: 0, lifetime: 0, debt: 0, tier: "bronze" },
    tier: tierOf(0),
    expiry: { enabled: expiryPolicy.enabled, days: expiryPolicy.days, upcoming: [] },
    rules,
    waitingOrders: { orders: [], more: 0 },
    history: [],
  };
  if (!empty.enabled) return empty;

  const spend = await spendablePoints(userId);
  if (!spend.profileId) return empty;
  const [profile, history, upcoming] = await Promise.all([
    CustomerProfile.findById(spend.profileId)
      .select("pendingLoyaltyPoints lifetimePoints tierPoints loyaltyTier")
      .lean<{
        pendingLoyaltyPoints?: number;
        lifetimePoints?: number;
        tierPoints?: number;
        loyaltyTier?: LoyaltyTier;
      } | null>(),
    options.history === 0
      ? Promise.resolve([])
      : loyaltyHistory(spend.profileId, { limit: options.history ?? 50 }),
    // Lots only carry an end date while the store's expiry is (or was) on.
    upcomingExpiries(spend.profileId, { limit: 3 }),
  ]);
  // A profile written before the window has none yet and reads as its lifetime
  // points until the first recompute, as the write path does.
  const tierPoints = Math.max(0, profile?.tierPoints ?? profile?.lifetimePoints ?? 0);
  // Only for the full page, and only when something is waiting.
  const waitingOrders =
    options.history !== 0 && (profile?.pendingLoyaltyPoints ?? 0) > 0
      ? await pendingOrderPoints(spend.profileId)
      : empty.waitingOrders;
  return {
    ...empty,
    balances: {
      available: spend.points,
      pending: Math.max(0, profile?.pendingLoyaltyPoints ?? 0),
      tierPoints,
      lifetime: Math.max(0, profile?.lifetimePoints ?? 0),
      debt: spend.debt,
      tier: profile?.loyaltyTier ?? "bronze",
    },
    tier: tierOf(tierPoints),
    expiry: { ...empty.expiry, upcoming },
    waitingOrders,
    history,
  };
}
