import { Types } from "mongoose";
import { User, getSettingsLean } from "@/models";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { AuthorizationError, NotFoundError } from "@/lib/api/errors";
import { canAccessPOS } from "@/lib/access/rbac";
import { isCustomerAccount } from "@/lib/access/customer-account";
import { isLoyaltyOn } from "@/lib/customers/loyalty";
import { redeemPolicy } from "@/lib/loyalty/redeem";
import { checkoutPointsAvailable } from "@/lib/store-credit/checkout-credit";

/**
 * GET /api/pos/customers/[id]/loyalty — the points an account customer can
 * spend at the till, what they owe, and the store's rules for spending them,
 * so the till works out the same quote the server holds the sale to
 * (`redeemQuote`).
 *
 * Only a customer account, like store credit: points hang off a `User`, and a
 * register must not be able to read any other account's balance by id.
 */
export const GET = withApi<{ id: string }>(
  { auth: "user", rateLimit: { action: "pos:customers:search", preset: "lenient" } },
  async ({ params, session }) => {
    if (!(await canAccessPOS(session.user))) throw new AuthorizationError();
    if (!Types.ObjectId.isValid(params.id)) throw new NotFoundError("Customer");
    const customer = await User.findById(params.id)
      .select("role roles")
      .lean<{ role?: string; roles?: string[] } | null>();
    if (!isCustomerAccount(customer)) throw new NotFoundError("Customer");

    const settings = await getSettingsLean();
    if (!isLoyaltyOn(settings.orders)) return successResponse({ enabled: false });
    const currency = String(settings.general?.defaultCurrency || "USD").toUpperCase();
    const { points, debt } = await checkoutPointsAvailable({ userId: params.id, currency });
    return successResponse({
      enabled: true,
      currency,
      points,
      debt,
      policy: redeemPolicy(settings.orders),
    });
  },
);
