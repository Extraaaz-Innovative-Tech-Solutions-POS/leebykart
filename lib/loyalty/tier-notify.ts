import "server-only";
import type { Types } from "mongoose";
import { CustomerProfile, getSettingsLean } from "@/models";
import { getSettings } from "@/models/settings.model";
import { isLoyaltyOn } from "@/lib/customers/loyalty";
import { tierDirection } from "@/lib/loyalty/tier-copy";
import { LOYALTY_TIER_ORDER, loyaltyTierRules, tierBonusPercent } from "@/lib/loyalty/tier-rules";
import { notifyCustomerLoyaltyTierChanged } from "@/lib/notifications/notifications";
import type { LoyaltyTier } from "@/types";

/**
 * Telling customers their loyalty level changed.
 *
 * Every write that moves a tier because of something a customer did — an order
 * released, a refund taking points back, points leaving the tier window —
 * keeps the level they were last told about in `loyaltyTierNotified`
 * (`tierFieldsStage`); a write made because the store changed its rules clears
 * it instead. This reads those marks: a profile whose level now differs from the
 * one it was told about gets one notice, from that level to the present one, and
 * the mark is removed; one that ended where it started — up and back down between
 * two runs — is cleared with nothing said.
 *
 * Run by the hourly loyalty cron after the tier window has been counted, so a
 * demotion from points leaving the window is told in the same run.
 */

const asTier = (value: unknown): LoyaltyTier =>
  (LOYALTY_TIER_ORDER as readonly unknown[]).includes(value) ? (value as LoyaltyTier) : "bronze";

export async function notifyTierChanges(
  params: { now?: Date; limit?: number } = {},
): Promise<{ promoted: number; demoted: number; settled: number }> {
  const now = params.now ?? new Date();
  const orders = (await getSettingsLean())?.orders;
  if (!isLoyaltyOn(orders)) {
    // Nobody can see a level while the store has loyalty switched off, so a
    // move made meanwhile is not announced when it comes back on.
    await CustomerProfile.updateMany(
      { loyaltyTierNotified: { $exists: true } },
      { $unset: { loyaltyTierNotified: "" } },
    );
    return { promoted: 0, demoted: 0, settled: 0 };
  }
  const rules = loyaltyTierRules(orders);
  // The whole document, for the channels and the mail's branding.
  const settings = await getSettings();
  const profiles = await CustomerProfile.find({ loyaltyTierNotified: { $exists: true } })
    .sort({ _id: 1 })
    .limit(params.limit ?? 500)
    .select("_id userId loyaltyTier loyaltyTierNotified tierPoints lifetimePoints")
    .lean<
      Array<{
        _id: Types.ObjectId;
        userId?: Types.ObjectId;
        loyaltyTier?: string | null;
        loyaltyTierNotified?: string | null;
        tierPoints?: number | null;
        lifetimePoints?: number | null;
      }>
    >();

  let promoted = 0;
  let demoted = 0;
  let settled = 0;
  for (const profile of profiles) {
    const from = asTier(profile.loyaltyTierNotified);
    const to = asTier(profile.loyaltyTier);
    // Claimed before the notice goes, only if the profile is still as it was
    // read: a run that dies after sending tells nobody twice, and a customer
    // who moved again in between is picked up whole by the next run.
    const claim = await CustomerProfile.updateOne(
      {
        _id: profile._id,
        loyaltyTierNotified: profile.loyaltyTierNotified as LoyaltyTier,
        // A bronze profile may have no tier written at all.
        loyaltyTier: (to === "bronze" ? { $in: ["bronze", null] } : to) as LoyaltyTier,
      },
      { $unset: { loyaltyTierNotified: "" } },
    );
    if (claim.modifiedCount === 0) continue;

    const direction = tierDirection(from, to);
    // A guest's profile has no account to tell, and a customer who came back to
    // the level they were told about has nothing new to hear.
    if (!profile.userId || direction === "same") {
      settled += 1;
      continue;
    }

    const earned = Math.max(0, Math.floor(profile.tierPoints ?? profile.lifetimePoints ?? 0));
    const regainAt =
      direction === "down" && from !== "bronze" ? rules.thresholds[from as "silver" | "gold" | "platinum"] : 0;
    await notifyCustomerLoyaltyTierChanged(
      {
        userId: String(profile.userId),
        from,
        to,
        bonusPercent: tierBonusPercent(to, rules),
        pointsToRegain: Math.max(0, regainAt - earned),
        windowMonths: rules.windowMonths,
        key: `loyalty-tier:${String(profile._id)}:${from}:${to}:${now.getTime()}`,
      },
      { settings },
    );
    if (direction === "up") promoted += 1;
    else demoted += 1;
  }
  return { promoted, demoted, settled };
}
