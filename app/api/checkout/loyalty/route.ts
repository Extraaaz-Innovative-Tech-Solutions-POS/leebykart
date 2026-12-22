import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { connectDB } from "@/lib/db";
import { Cart } from "@/models";
import { getSettings } from "@/models/settings.model";
import { isLoyaltyOn } from "@/lib/customers/loyalty";
import { redeemPolicy } from "@/lib/loyalty/redeem";
import { checkoutPointsAvailable } from "@/lib/store-credit/checkout-credit";

/**
 * What the signed-in shopper's loyalty points can pay at this checkout: the
 * points they can spend — their balance, plus what an earlier try at the same
 * checkout is holding — what they owe, and the store's rules, so the page
 * works out the same quote the server will (`redeemQuote`). Nothing for a guest,
 * and `enabled: false` while the store has loyalty switched off.
 */
export const GET = withApi(
  { auth: "user", rateLimit: { action: "checkout:loyalty", preset: "lenient" } },
  async ({ session }) => {
    await connectDB();
    const settings = await getSettings();
    if (!isLoyaltyOn(settings.orders)) return successResponse({ enabled: false });
    const currency = String(settings.general?.defaultCurrency || "USD").toUpperCase();
    const cart = await Cart.findOne({ userId: session.user.id })
      .select("_id")
      .lean<{ _id: unknown } | null>();
    const { points, debt } = await checkoutPointsAvailable({
      userId: session.user.id,
      cartId: cart?._id,
      currency,
    });
    return successResponse({
      enabled: true,
      currency,
      points,
      debt,
      policy: redeemPolicy(settings.orders),
    });
  },
);
