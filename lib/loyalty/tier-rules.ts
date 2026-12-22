import type { LoyaltyTier } from "@/types";

/**
 * Loyalty tiers, with no database in sight.
 *
 * Deliberately free of `server-only`, like lib/customers/loyalty.ts: the
 * account page and the admin settings preview a tier with the same rules the
 * write path stores, so the two cannot disagree about a threshold.
 *
 * A tier comes from the points a customer EARNED in a rolling window — twelve
 * months by default — not from every point they ever earned, and not from the
 * ones they spent. Points released for an order count when they are released;
 * points taken back for a refund count against the window they are taken in. A
 * customer who stops earning slides down as their points leave the window.
 */

export const LOYALTY_TIER_ORDER = ["bronze", "silver", "gold", "platinum"] as const;

export const DEFAULT_LOYALTY_TIER_WINDOW_MONTHS = 12;
export const MIN_LOYALTY_TIER_WINDOW_MONTHS = 1;
export const MAX_LOYALTY_TIER_WINDOW_MONTHS = 36;

/** Points to earn within the window to reach each tier. */
export const DEFAULT_LOYALTY_TIER_THRESHOLDS = {
  silver: 500,
  gold: 2000,
  platinum: 5000,
} as const;
export const MAX_LOYALTY_TIER_THRESHOLD = 100_000_000;

/** Extra points a tier earns on an order, in percent. Bronze never earns extra. */
export const DEFAULT_LOYALTY_TIER_BONUS_PERCENT = 0;
export const MAX_LOYALTY_TIER_BONUS_PERCENT = 100;

/** The store settings the rules read — `orders` in the settings document. */
export interface LoyaltyTierSettingsLike {
  loyaltyTierWindowMonths?: number | null;
  loyaltyTierSilverPoints?: number | null;
  loyaltyTierGoldPoints?: number | null;
  loyaltyTierPlatinumPoints?: number | null;
  loyaltyTierSilverBonus?: number | null;
  loyaltyTierGoldBonus?: number | null;
  loyaltyTierPlatinumBonus?: number | null;
}

export interface LoyaltyTierRules {
  /** How many months back the points that decide the tier are counted. */
  windowMonths: number;
  /** Points earned in the window to reach each tier. */
  thresholds: { silver: number; gold: number; platinum: number };
  /** Extra points each tier earns on an order, in percent. */
  bonusPercent: Record<LoyaltyTier, number>;
}

export const DEFAULT_LOYALTY_TIER_RULES: LoyaltyTierRules = {
  windowMonths: DEFAULT_LOYALTY_TIER_WINDOW_MONTHS,
  thresholds: { ...DEFAULT_LOYALTY_TIER_THRESHOLDS },
  bonusPercent: { bronze: 0, silver: 0, gold: 0, platinum: 0 },
};

const finite = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const wholeAtLeast = (value: unknown, fallback: number, min: number, max: number): number => {
  const n = finite(value);
  if (n === null) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
};

const percentOf = (value: unknown): number => {
  const n = finite(value);
  if (n === null || n <= 0) return DEFAULT_LOYALTY_TIER_BONUS_PERCENT;
  // Two decimals are plenty for a bonus; anything finer is noise.
  return Math.min(MAX_LOYALTY_TIER_BONUS_PERCENT, Math.round(n * 100) / 100);
};

/**
 * The store's tier rules, with a default for anything missing or unusable. The
 * thresholds always climb: a tier that asks for no more than the one below it
 * is raised to one point above, so a misconfigured store never has a tier that
 * cannot be told apart from the last.
 */
export function loyaltyTierRules(
  orders: LoyaltyTierSettingsLike | null | undefined,
): LoyaltyTierRules {
  const silver = wholeAtLeast(
    orders?.loyaltyTierSilverPoints,
    DEFAULT_LOYALTY_TIER_THRESHOLDS.silver,
    1,
    MAX_LOYALTY_TIER_THRESHOLD,
  );
  const gold = Math.max(
    silver + 1,
    wholeAtLeast(
      orders?.loyaltyTierGoldPoints,
      DEFAULT_LOYALTY_TIER_THRESHOLDS.gold,
      1,
      MAX_LOYALTY_TIER_THRESHOLD,
    ),
  );
  const platinum = Math.max(
    gold + 1,
    wholeAtLeast(
      orders?.loyaltyTierPlatinumPoints,
      DEFAULT_LOYALTY_TIER_THRESHOLDS.platinum,
      1,
      MAX_LOYALTY_TIER_THRESHOLD,
    ),
  );
  return {
    windowMonths: wholeAtLeast(
      orders?.loyaltyTierWindowMonths,
      DEFAULT_LOYALTY_TIER_WINDOW_MONTHS,
      MIN_LOYALTY_TIER_WINDOW_MONTHS,
      MAX_LOYALTY_TIER_WINDOW_MONTHS,
    ),
    thresholds: { silver, gold, platinum },
    bonusPercent: {
      bronze: 0,
      silver: percentOf(orders?.loyaltyTierSilverBonus),
      gold: percentOf(orders?.loyaltyTierGoldBonus),
      platinum: percentOf(orders?.loyaltyTierPlatinumBonus),
    },
  };
}

/** The tier a number of points earned in the window reaches. */
export function tierForPoints(
  points: number,
  rules: LoyaltyTierRules = DEFAULT_LOYALTY_TIER_RULES,
): LoyaltyTier {
  if (points >= rules.thresholds.platinum) return "platinum";
  if (points >= rules.thresholds.gold) return "gold";
  if (points >= rules.thresholds.silver) return "silver";
  return "bronze";
}

/**
 * {@link tierForPoints} expressed for MongoDB, so a balance change and the tier
 * it implies land in a single write. The write path uses THIS, never the
 * function above; `tests/loyalty-tiers.test.ts` evaluates the pair against each
 * other at every boundary.
 */
export function tierSwitchExpression(
  rules: LoyaltyTierRules = DEFAULT_LOYALTY_TIER_RULES,
  /** A field path ("$tierPoints") or any expression that reads as the points. */
  field: string | Record<string, unknown> = "$tierPoints",
) {
  return {
    $switch: {
      branches: [
        { case: { $gte: [field, rules.thresholds.platinum] }, then: "platinum" },
        { case: { $gte: [field, rules.thresholds.gold] }, then: "gold" },
        { case: { $gte: [field, rules.thresholds.silver] }, then: "silver" },
      ],
      default: "bronze",
    },
  } as const;
}

/**
 * The fields an update pipeline sets with the tier. Besides `loyaltyTier`,
 * `loyaltyTierNotified` holds the tier the customer was last told about: a
 * write that CHANGES the tier leaves the old one there when nothing holds it
 * yet, so the notifier (lib/loyalty/tier-notify.ts) can say what they went from.
 * A change undone before it runs leaves the two equal, which says nothing, and
 * the notifier clears it. Absent while no change is waiting.
 *
 * Every field reads the document as it was before the stage, so `$loyaltyTier`
 * is the old tier even though the same stage sets it.
 */
export function tierFieldsStage(tier: unknown): Record<string, unknown> {
  const before = { $ifNull: ["$loyaltyTier", "bronze"] };
  return {
    loyaltyTier: tier,
    loyaltyTierNotified: {
      $cond: [
        { $ne: [tier, before] },
        { $ifNull: ["$loyaltyTierNotified", before] },
        "$loyaltyTierNotified",
      ],
    },
  };
}

export interface LoyaltyTierProgress {
  tier: LoyaltyTier;
  /** The tier above, with the points still to earn for it; null at the top. */
  next: { tier: LoyaltyTier; pointsNeeded: number } | null;
  /** Points earned in the window, never below nothing. */
  points: number;
}

/** Where a number of points earned in the window leaves a customer on the ladder. */
export function tierProgress(
  points: number,
  rules: LoyaltyTierRules = DEFAULT_LOYALTY_TIER_RULES,
): LoyaltyTierProgress {
  const earned = Math.max(0, Math.floor(Number(points) || 0));
  const tier = tierForPoints(earned, rules);
  const nextTier = LOYALTY_TIER_ORDER[LOYALTY_TIER_ORDER.indexOf(tier) + 1];
  if (!nextTier) return { tier, next: null, points: earned };
  const target = rules.thresholds[nextTier as "silver" | "gold" | "platinum"];
  return { tier, next: { tier: nextTier, pointsNeeded: Math.max(0, target - earned) }, points: earned };
}

/** The extra points a tier earns on an order, in percent. */
export function tierBonusPercent(
  tier: LoyaltyTier | null | undefined,
  rules: LoyaltyTierRules = DEFAULT_LOYALTY_TIER_RULES,
): number {
  return rules.bonusPercent[tier ?? "bronze"] ?? 0;
}

/**
 * What a customer spends for each point once their tier's bonus is counted: a
 * 25% bonus makes a point cost four fifths of the rate. Used to award an order
 * and, with the bonus stamped on the order, to work out what a refund takes
 * back — the same arithmetic both ways, so the two cannot drift apart.
 */
export function effectiveSpendPerPoint(spendPerPoint: number, bonusPercent: number | null | undefined): number {
  const bonus = Number(bonusPercent);
  if (!Number.isFinite(bonus) || bonus <= 0) return spendPerPoint;
  return spendPerPoint / (1 + bonus / 100);
}

/**
 * The start of the window that ends at `now`: the same day `months` calendar
 * months earlier, or the last day of that month when it is shorter (31 March
 * less one month is 28 February, not 3 March).
 */
export function tierWindowStart(now: Date, months: number): Date {
  const end = new Date(now.getTime());
  const day = end.getUTCDate();
  const target = new Date(
    Date.UTC(
      end.getUTCFullYear(),
      end.getUTCMonth() - Math.max(0, Math.floor(months)),
      1,
      end.getUTCHours(),
      end.getUTCMinutes(),
      end.getUTCSeconds(),
      end.getUTCMilliseconds(),
    ),
  );
  const daysInMonth = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(day, daysInMonth));
  return target;
}
