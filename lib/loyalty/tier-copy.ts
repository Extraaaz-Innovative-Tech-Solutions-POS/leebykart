import type { LoyaltyTier } from "@/types";
import { LOYALTY_TIER_ORDER } from "@/lib/loyalty/tier-rules";

/**
 * What a customer is told when their loyalty level changes, with no database in
 * sight. In English, like the other notices the server writes itself (store
 * credit, a payout): the in-app row and the email carry these exact words.
 */

const NAMES: Record<LoyaltyTier, string> = {
  bronze: "Bronze",
  silver: "Silver",
  gold: "Gold",
  platinum: "Platinum",
};

export const tierDisplayName = (tier: LoyaltyTier): string => NAMES[tier] ?? "Bronze";

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

/** Whether the customer went up the ladder, down it, or nowhere. */
export function tierDirection(from: LoyaltyTier, to: LoyaltyTier): "up" | "down" | "same" {
  const rank = (tier: LoyaltyTier) => LOYALTY_TIER_ORDER.indexOf(tier);
  if (rank(to) > rank(from)) return "up";
  if (rank(to) < rank(from)) return "down";
  return "same";
}

export interface TierChange {
  from: LoyaltyTier;
  to: LoyaltyTier;
  /** Extra points the new level earns on an order, in percent. */
  bonusPercent: number;
  /** On a drop: the points to earn to get the old level back. */
  pointsToRegain?: number;
  /** How many months back the points that decide the level are counted. */
  windowMonths: number;
}

/** The title and the sentence for a change of level; null when nothing changed. */
export function tierChangeCopy(change: TierChange): { title: string; message: string } | null {
  const direction = tierDirection(change.from, change.to);
  if (direction === "same") return null;
  const to = tierDisplayName(change.to);
  if (direction === "up") {
    const bonus =
      change.bonusPercent > 0 ? ` It earns ${change.bonusPercent}% more points on every order.` : "";
    return {
      title: `You've reached ${to}`,
      message: `Your loyalty level is now ${to}.${bonus}`,
    };
  }
  const regain =
    change.pointsToRegain && change.pointsToRegain > 0
      ? ` Earn ${plural(change.pointsToRegain, "more point", "more points")} to get back to ${tierDisplayName(change.from)}.`
      : "";
  return {
    title: `Your loyalty level is now ${to}`,
    message:
      `Your loyalty level moved from ${tierDisplayName(change.from)} to ${to}.${regain}` +
      ` Points count toward your level for ${plural(change.windowMonths, "month", "months")}.`,
  };
}
