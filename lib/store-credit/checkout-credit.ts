import "server-only";

import { Vendor } from "@/models/vendor.model";
import { ValidationError } from "@/lib/api/errors";
import { COD_COLLECTED_BY } from "@/config/app.config";
import { isLoyaltyOn } from "@/lib/customers/loyalty";
import { resolveCodCollector } from "@/lib/payments/cod-collection";
import { quantizeToCurrency } from "@/lib/intl/money";
import { checkoutCreditAvailable, checkoutPointsInPlay } from "@/lib/store-credit/store-credit";
import {
  pointsLeavingSomethingDue,
  pointsToAmount,
  pointsToApply,
  redeemPolicy,
  redeemQuote,
  type RedeemPolicy,
  type RedeemQuote,
  type RedeemSettingsLike,
} from "@/lib/loyalty/redeem";
import { spendablePoints } from "@/lib/loyalty/redemption";

/**
 * How much of a checkout the shopper's store credit pays (R8).
 *
 * What they hold in the order's currency, up to what is due now. Nothing for a
 * guest, nothing when they untick it, and nothing on a pre-order — its balance
 * is charged later, on its own terms. Refused, rather than quietly dropped,
 * where the shopper was shown it and it cannot be used: the page said the rest
 * was all they would pay.
 */
export async function checkoutStoreCredit(params: {
  /** The signed-in shopper; a guest holds no credit. */
  userId?: string | null;
  /** Unticked by the shopper. On by default. */
  useStoreCredit?: boolean;
  currency: string;
  cartId: unknown;
  /** What is due now, before any credit. */
  dueNow: number;
  hasPreorder: boolean;
  paymentMethod: string;
  /** The sellers whose consignments the order will have — for cash on delivery. */
  vendorIds?: string[];
  /** `settings.shipping.codCollectedBy`. */
  codCollectedByDefault?: string;
  /**
   * `checkoutCreditAvailable` for this shopper, currency and cart, when the
   * caller started it early: the checkout reads it alongside its product and
   * seller reads instead of after them. The hold re-checks the balance when
   * it is written, so an early read only decides how much to ask for.
   */
  available?: Promise<number> | null;
}): Promise<number> {
  const payingWithCredit = params.paymentMethod === "store_credit";
  if (!params.userId) {
    if (payingWithCredit) {
      throw new ValidationError({ paymentMethod: ["Sign in to pay with store credit"] });
    }
    return 0;
  }
  if (params.useStoreCredit === false && !payingWithCredit) return 0;
  if (params.hasPreorder) {
    if (payingWithCredit) {
      throw new ValidationError({
        paymentMethod: ["Store credit can't be used on pre-orders"],
      });
    }
    return 0;
  }

  const available = await (params.available ??
    checkoutCreditAvailable({
      customerId: params.userId,
      currency: params.currency,
      cartId: String(params.cartId),
    }));
  const credit = quantizeToCurrency(
    Math.min(available, Math.max(0, Number(params.dueNow) || 0)),
    params.currency,
  );
  if (!(credit > 0)) {
    if (payingWithCredit) {
      throw new ValidationError({
        paymentMethod: ["You have no store credit to pay with. Choose another way to pay."],
      });
    }
    return 0;
  }

  // The hosted card page is built from the order's lines and cannot show a
  // credit beside them — the store's card form can.
  if (params.paymentMethod === "card") {
    throw new ValidationError({
      paymentMethod: [
        "Store credit can't be used with this card payment. Untick store credit, or choose another way to pay.",
      ],
    });
  }
  // A seller whose own van takes the cash would pocket the part the store's
  // credit paid for.
  if (
    params.paymentMethod === "cod" &&
    (await sellersCollectCash(params.vendorIds || [], params.codCollectedByDefault))
  ) {
    throw new ValidationError({
      paymentMethod: [
        "Store credit can't be used with cash on delivery from this seller. Untick store credit, or choose another way to pay.",
      ],
    });
  }
  return credit;
}

/** Whether any seller on the order takes the cash at the door themselves. */
export async function sellersCollectCash(
  vendorIds: string[],
  codCollectedByDefault?: string,
): Promise<boolean> {
  const ids = [...new Set(vendorIds.filter(Boolean))];
  if (ids.length === 0) return false;
  const vendors = await Vendor.find({ _id: { $in: ids } })
    .select("isDefault shipping.codCollectedBy")
    .lean<Array<{ isDefault?: boolean; shipping?: { codCollectedBy?: string } }>>();
  return vendors.some(
    (vendor) =>
      !vendor.isDefault &&
      resolveCodCollector({
        storeDefault: codCollectedByDefault,
        vendorPreference: vendor.shipping?.codCollectedBy,
      }) === COD_COLLECTED_BY.VENDOR,
  );
}

/**
 * The points a shopper can spend at the checkout of one cart, and what they
 * owe: what their lots hold, plus what an earlier try at this same checkout is
 * holding — that hold is given back, or picked up again, when this one takes
 * its own (`holdCheckoutCredit`), so it is theirs to spend here, as the credit
 * held beside it is (`checkoutCreditAvailable`).
 */
export async function checkoutPointsAvailable(params: {
  userId: string;
  cartId?: unknown;
  currency: string;
}): Promise<{ points: number; debt: number }> {
  const [held, inPlay] = await Promise.all([
    spendablePoints(params.userId),
    params.cartId
      ? checkoutPointsInPlay({
          customerId: params.userId,
          currency: params.currency,
          cartId: String(params.cartId),
        })
      : Promise.resolve(0),
  ]);
  return { points: held.points + inPlay, debt: held.debt };
}

/**
 * What a checkout could pay in points, whatever the shopper has asked for: what
 * they can spend, what they owe, the store's rules and the quote those make.
 * Read for a quote, so a screen can offer points before they are chosen.
 */
export interface LoyaltyOffer {
  availablePoints: number;
  debt: number;
  policy: RedeemPolicy;
  quote: RedeemQuote;
}

/**
 * How much of a checkout the shopper's loyalty points pay.
 *
 * Only what they chose to spend (`requestedPoints`), held to what the store
 * allows: a share of the order's goods, no more than is due, no more than they
 * hold, and nothing while they owe points. Taken before store credit, which
 * then covers what is left. Never all of what is due unless the order is paid
 * with store credit. Nothing for a guest, on a pre-order, or while the store
 * has loyalty switched off.
 *
 * Points are held with the same hold as credit, so they meet the same limits.
 * Refused, rather than quietly dropped, where the shopper was shown them and
 * they cannot be used: the hosted card page cannot show a line for them beside
 * the order's, and a seller whose own van takes the cash would pocket the part
 * the store's points paid for.
 *
 * `forQuote` is for pricing without placing: it reads the offer (`offer`) even
 * when no points were asked for, and says why points were left out (`refusal`)
 * instead of refusing, so a quote can still show its totals.
 */
export async function checkoutLoyaltyPoints(params: {
  userId?: string | null;
  /** The shopper's cart, so points an earlier try at this checkout holds count as theirs. */
  cartId?: unknown;
  /** The points the shopper chose to spend; none unless they chose. */
  requestedPoints?: number | null;
  currency: string;
  /** The store's `orders` settings. */
  orders?: RedeemSettingsLike | null;
  /** The order's goods after discounts — what the cap is a share of. */
  eligibleAmount: number;
  /** What is due now, before any points or credit. */
  dueNow: number;
  hasPreorder: boolean;
  paymentMethod: string;
  vendorIds?: string[];
  /** `settings.shipping.codCollectedBy`. */
  codCollectedByDefault?: string;
  /** Pricing a quote: report the offer and any refusal rather than throw one. */
  forQuote?: boolean;
}): Promise<{ points: number; amount: number; offer?: LoyaltyOffer; refusal?: string }> {
  const none = { points: 0, amount: 0 };
  if (!isLoyaltyOn(params.orders) || !params.userId) return none;
  if (params.hasPreorder) return none;
  const asked = Math.floor(Number(params.requestedPoints) || 0);
  if (!(asked > 0) && !params.forQuote) return none;

  const policy = redeemPolicy(params.orders);
  const held = await checkoutPointsAvailable({
    userId: params.userId,
    cartId: params.cartId,
    currency: params.currency,
  });
  const whole = redeemQuote({
    policy,
    currency: params.currency,
    availablePoints: held.points,
    debt: held.debt,
    eligibleAmount: params.eligibleAmount,
    dueNow: params.dueNow,
  });
  // Points never pay for all of an order paid by a method that must be asked
  // for something: a gateway asked for nothing fails, and a cash order with
  // nothing to collect has no way to be marked paid. Something is always left;
  // only paying "with store credit" (which takes what points and credit leave)
  // may cover the lot.
  const room =
    params.paymentMethod === "store_credit"
      ? whole.maxPoints
      : pointsLeavingSomethingDue(whole.maxPoints, params.dueNow, policy, params.currency);
  const quote: RedeemQuote =
    room === whole.maxPoints
      ? whole
      : room > 0
        ? { maxPoints: room, maxAmount: pointsToAmount(room, policy, params.currency) }
        : { maxPoints: 0, maxAmount: 0, blockedBy: whole.blockedBy ?? "nothing_due" };
  const offer: LoyaltyOffer | undefined = params.forQuote
    ? { availablePoints: held.points, debt: held.debt, policy, quote }
    : undefined;
  const nothing = offer ? { ...none, offer } : none;
  if (!(asked > 0)) return nothing;
  const points = pointsToApply(asked, quote);
  if (!(points > 0)) return nothing;

  try {
    if (params.paymentMethod === "card") {
      throw new ValidationError({
        paymentMethod: [
          "Points can't be used with this card payment. Remove them, or choose another way to pay.",
        ],
      });
    }
    if (
      params.paymentMethod === "cod" &&
      (await sellersCollectCash(params.vendorIds || [], params.codCollectedByDefault))
    ) {
      throw new ValidationError({
        paymentMethod: [
          "Points can't be used with cash on delivery from this seller. Remove them, or choose another way to pay.",
        ],
      });
    }
  } catch (error) {
    // A quote still prices the order, without them, and says why.
    if (params.forQuote && error instanceof ValidationError) {
      return { ...none, ...(offer ? { offer } : {}), refusal: error.errors.paymentMethod?.[0] ?? error.message };
    }
    throw error;
  }
  return {
    points,
    amount: pointsToAmount(points, policy, params.currency),
    ...(offer ? { offer } : {}),
  };
}
