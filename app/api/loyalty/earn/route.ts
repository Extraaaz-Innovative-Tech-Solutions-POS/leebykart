import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { connectDB } from "@/lib/db";
import { CustomerProfile } from "@/models";
import { getSettings } from "@/models/settings.model";
import { isCustomerAccount } from "@/lib/access/customer-account";
import { isLoyaltyOn, normalizeSpendPerPoint } from "@/lib/customers/loyalty";
import { loyaltyTierRules, tierBonusPercent } from "@/lib/loyalty/tier-rules";
import type { LoyaltyEarnRule } from "@/lib/loyalty/earn-estimate";

/**
 * What a shopper earns for what they spend: the store's rate, and the extra
 * their tier pays when they are signed in. The product page, the cart and the
 * checkout work out "you'll earn about N points" from it
 * (`lib/loyalty/earn-estimate.ts`), the same arithmetic the award uses.
 *
 * Open to guests, who earn on their email like anyone. A signed-in admin, team
 * member or seller earns nothing from their own orders (`awardOrderLoyaltyPoints`
 * gives points to shoppers only), so they are told nothing; nor is anyone while
 * the store has loyalty switched off.
 */
export const GET = withApi(
  { auth: "optional", rateLimit: { action: "loyalty:earn", preset: "lenient" } },
  async ({ session }) => {
    const off: LoyaltyEarnRule = { enabled: false, spendPerPoint: 0, bonusPercent: 0 };
    if (session?.user && !isCustomerAccount(session.user as { role?: string; roles?: string[] })) {
      return successResponse(off);
    }

    await connectDB();
    const settings = await getSettings();
    if (!isLoyaltyOn(settings.orders)) return successResponse(off);
    let bonusPercent = 0;
    if (session?.user?.id) {
      const profile = await CustomerProfile.findOne({ userId: session.user.id })
        .select("loyaltyTier")
        .lean<{ loyaltyTier?: "bronze" | "silver" | "gold" | "platinum" } | null>();
      bonusPercent = tierBonusPercent(profile?.loyaltyTier, loyaltyTierRules(settings.orders));
    }
    return successResponse<LoyaltyEarnRule>({
      enabled: true,
      spendPerPoint: normalizeSpendPerPoint(settings.orders?.loyaltySpendPerPoint),
      bonusPercent,
    });
  },
);
