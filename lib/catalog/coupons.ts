import { Types } from "mongoose";
import { Affiliate, Coupon, Order, Product, User } from "@/models";
import { ValidationError } from "@/lib/api/errors";
import { COUPON_SOURCE, CouponStatus, CouponType } from "@/models/coupon.model";
import { ORDER_STATUS, PAYMENT_STATUS } from "@/config/app.config";
import {
  isFreeShippingCouponType,
} from "@/lib/catalog/discounts";
import {
  currencyPriceScale,
  formatCurrency,
  quantizeToCurrency,
  roundMoney,
} from "@/lib/intl/money";
import { splitCouponAcrossLines } from "@/lib/orders/coupon-line-split";
import { couponRuleErrors } from "@/lib/catalog/coupon-rules";

/**
 * How long an unbound checkout preparation keeps its coupon use. Once a
 * gateway can take payment the durable reservation stays until that checkout
 * commits or closes; it is never released just because this window elapsed.
 */
export const COUPON_HOLD_WINDOW_MS = 30 * 60 * 1000;

/**
 * Why a code does not apply, as a stable word: the same refusal the website
 * prints as a sentence, for a client that words it itself (the shopper app's
 * COUPON_INVALID and coupon list, contracts/mobile/shop/v1/coupons.ts).
 */
export const COUPON_REFUSALS = [
  "NOT_FOUND",
  "NOT_ACTIVE",
  "NOT_STARTED",
  "EXPIRED",
  "USAGE_LIMIT_REACHED",
  "ALREADY_USED",
  "MINIMUM_NOT_MET",
  "NOT_FOR_THIS_CART",
  "QUOTED_PRICE",
  "SHIPPING_ALREADY_FREE",
  "NO_SELLER_DELIVERY",
  "NOT_NEW_CUSTOMER",
] as const;
export type CouponRefusal = (typeof COUPON_REFUSALS)[number];

/**
 * A code refused by `validateAndCalculateCoupon`. Still a `ValidationError`
 * with the message and field it always had, so the website reads it as
 * before; `refusal` (also `details.couponRefusal`) says which rule, and a
 * minimum not met carries what the cart is short of.
 */
export class CouponRefusedError extends ValidationError {
  constructor(
    readonly refusal: CouponRefusal,
    message: string,
    readonly facts: { minOrderAmount?: number; shortBy?: number; startsAt?: Date } = {},
    /** Shown on the code field; the delivery refusals never were. */
    onCode = true,
  ) {
    super(onCode ? { code: [message] } : message);
    this.name = "CouponRefusedError";
    this.details = { couponRefusal: refusal };
  }
}

interface CouponCartItem {
  productId: string;
  price: number;
  quantity: number;
  categoryId?: string;
  vendorId?: string;
  /**
   * Priced by a quote offer (lib/quotes/quote-offer.ts). A negotiated price is
   * already the discount the merchant chose to give, so a code never comes
   * off it — the way a Shopify draft-order invoice takes no discount code.
   * The rest of the cart is discounted as usual.
   */
  quoted?: boolean;
}

interface ValidatedCouponResult {
  couponId: string;
  reservationId?: string;
  code: string;
  type: CouponType;
  value: number;
  discount: number;
  discountTarget: "subtotal" | "shipping";
  maxDiscount?: number;
  description?: string;
  /**
   * The goods discount split by the vendor whose items earned it, for a coupon
   * limited to some of the cart — one vendor's own coupon, or a product or
   * category list. Absent for a coupon on the whole cart, whose discount every
   * line shares in proportion, which is what the order already assumes.
   *
   * Recorded because the order keeps one `discount`, and everything that
   * divides it among vendors — the ledger, the payout, a return — divided it by
   * each vendor's sales. Vendor A's 20-off coupon then came 10 off A and 10 off
   * vendor B, who never offered it. See `couponDiscount` on the sub-order.
   */
  vendorShares?: Record<string, number>;
  /**
   * The cart's products this coupon's goods discount came off, alongside
   * `vendorShares` for a scoped coupon. A seller's share lands on these lines
   * only — spread over all of the seller's lines, a coupon on in-stock X also
   * cut the balance owed later on the same seller's pre-order P.
   */
  eligibleProductIds?: string[];
  /**
   * A free-shipping coupon's discount split by the vendor whose delivery it
   * paid for. One seller's own free-shipping coupon used to wipe out every
   * seller's delivery charge on a split order — the coupon was priced off the
   * whole order's shipping, and the loss was then spread over everyone who
   * carried a parcel. See `shippingDiscount` on the sub-order.
   */
  shippingShares?: Record<string, number>;
  /** The seller whose delivery a seller's own free-shipping coupon pays for. */
  shippingVendorId?: string;
  /**
   * Who pays for the discount — the store, or the sellers whose items it
   * discounts — for delivery as much as for goods. A vendor's own coupon is
   * always theirs; a store coupon says which (absent: the store). See
   * `fundedBy` on the Coupon model.
   */
  fundedBy: "platform" | "vendor";
  /** Set on a code the store made itself — see `COUPON_SOURCE`. */
  source?: string;
  /** The affiliate this code is the personal coupon of (`source` "affiliate"). */
  affiliateId?: string;
  /** The `TrackingCode` behind an affiliate's code. */
  trackingCodeId?: string;
}

type ValidateCouponParams = {
  code: string;
  subtotal: number;
  shippingCost?: number;
  /**
   * Delivery is not priced yet (the app's coupon list, before checkout): a
   * free-shipping coupon is judged on everything else and answers a zero
   * discount, where it would otherwise be refused as "already free".
   */
  shippingUnknown?: boolean;
  /**
   * What each vendor's delivery costs, when the cart was rated per vendor.
   * Without it a coupon scoped to one seller cannot tell their delivery from
   * anyone else's, and falls back to the whole order's shipping.
   */
  shippingByVendor?: Record<string, number>;
  cartItems: CouponCartItem[];
  /** The shopper's account — for a guest, the account their email belongs to. */
  userId?: string;
  /** The email the order is placed under, so a guest has a limit too. */
  email?: string;
  /**
   * The store currency: the discount and its split are rounded to what it
   * can hold, and the minimum-order message is written in it. Omitted, cents.
   */
  currency?: string | null;
};

function normalizeObjectId(value?: string) {
  if (!value) return null;
  if (!Types.ObjectId.isValid(value)) return null;
  return String(new Types.ObjectId(value));
}

async function enrichMissingProductRefs(items: CouponCartItem[]) {
  const missingRefProductIds = items
    .filter((item) => !item.categoryId || !item.vendorId)
    .map((item) => normalizeObjectId(item.productId))
    .filter(Boolean) as string[];

  if (missingRefProductIds.length === 0) return items;

  const products = await Product.find(
    { _id: { $in: missingRefProductIds } },
    { category: 1, vendorId: 1 },
  ).lean();

  const refsByProductId = new Map(
    products.map((product) => [
      String(product._id),
      {
        categoryId: String(product.category || ""),
        vendorId: String(
          (product as { vendorId?: unknown }).vendorId || "",
        ),
      },
    ]),
  );

  return items.map((item) => {
    if (item.categoryId && item.vendorId) return item;
    const refs = refsByProductId.get(item.productId);
    return {
      ...item,
      categoryId: item.categoryId || refs?.categoryId || undefined,
      vendorId: item.vendorId || refs?.vendorId || undefined,
    };
  });
}

function isLegacyFreeShippingCoupon(coupon: {
  code?: string;
  label?: string;
  description?: string;
  type?: string;
  value?: number;
}) {
  if (isFreeShippingCouponType(coupon.type)) return true;
  if (coupon.type !== CouponType.PERCENTAGE || Number(coupon.value || 0) < 100) {
    return false;
  }

  const code = String(coupon.code || "").trim().toUpperCase();
  const text = `${coupon.label || ""} ${coupon.description || ""}`.toLowerCase();
  return (
    code === "FREESHIP" ||
    code === "FREE_SHIPPING" ||
    code === "FREE-SHIPPING" ||
    text.includes("free shipping")
  );
}

function resolveCouponType(coupon: {
  code?: string;
  label?: string;
  description?: string;
  type?: string;
  value?: number;
}) {
  return isLegacyFreeShippingCoupon(coupon)
    ? CouponType.FREE_SHIPPING
    : coupon.type;
}

type CouponScope = {
  vendorId?: unknown;
  applicableProducts?: unknown[] | null;
  applicableCategories?: unknown[] | null;
  excludedProducts?: unknown[] | null;
};

/**
 * Whether a coupon's scope reaches one cart line — its seller, its product or
 * category list, and its exclusions. The one rule both the discount itself and
 * the per-line record of it (`resolveCouponLineEligibility`) are decided by.
 */
function isCartLineInCouponScope(
  coupon: CouponScope,
  item: Pick<CouponCartItem, "productId" | "categoryId" | "vendorId">,
): boolean {
  const itemProductId = normalizeObjectId(item.productId);
  const itemCategoryId = normalizeObjectId(item.categoryId);
  const itemVendorId = normalizeObjectId(item.vendorId);
  const couponVendorId = normalizeObjectId(String(coupon.vendorId || ""));
  if (couponVendorId && itemVendorId !== couponVendorId) return false;

  const hasProductOrCategoryScope = Boolean(
    coupon.applicableProducts?.length || coupon.applicableCategories?.length,
  );
  if (hasProductOrCategoryScope) {
    const isProductApplicable = coupon.applicableProducts?.some(
      (id) => String(id) === itemProductId,
    );
    const isCategoryApplicable = coupon.applicableCategories?.some(
      (id) => String(id) === itemCategoryId,
    );
    if (!isProductApplicable && !isCategoryApplicable) return false;
  }

  return !coupon.excludedProducts?.some((id) => String(id) === itemProductId);
}

/**
 * Which of an order's lines the coupon's discount came off, for recording each
 * line's share of it (see `splitCouponAcrossLines`). Read from the coupon as
 * it stands when the order is written — the same moment the discount was just
 * validated against. A coupon that can no longer be found reaches every line,
 * which is how its discount was shared before any of this was recorded.
 */
async function resolveCouponLineEligibility(
  couponId: string | null | undefined,
  lines: Array<Pick<CouponCartItem, "productId" | "categoryId" | "vendorId">>,
): Promise<boolean[]> {
  const everyLine = lines.map(() => true);
  const id = normalizeObjectId(couponId || "");
  if (!id || lines.length === 0) return everyLine;
  const coupon = await Coupon.findById(id)
    .select("vendorId applicableProducts applicableCategories excludedProducts")
    .lean<CouponScope | null>();
  if (!coupon) return everyLine;
  const withRefs = await enrichMissingProductRefs(
    lines.map((line) => ({ ...line, price: 0, quantity: 0 })),
  );
  return withRefs.map((line) => isCartLineInCouponScope(coupon, line));
}

/**
 * Each order line's share of the coupon's goods discount, to be written onto
 * the line as `couponDiscount`. Null where there is nothing to record — no
 * coupon, or one that discounted delivery rather than goods — which leaves the
 * lines without the field, exactly as every earlier order has them.
 */
export async function resolveCouponLineDiscounts(params: {
  coupon?: {
    couponId?: string | null;
    type?: string | null;
    vendorShares?: Record<string, number> | null;
    /** From validation, when known; otherwise read back from the coupon. */
    eligibleProductIds?: string[] | null;
  } | null;
  /** What came off the goods — the order's discount, never a shipping one. */
  goodsDiscount: number;
  lines: Array<{
    productId: string;
    vendorId?: string | null;
    price: number;
    quantity: number;
    quoted?: boolean;
  }>;
  currency: string;
}): Promise<number[] | null> {
  const { coupon, lines } = params;
  const goodsDiscount = Math.max(0, Number(params.goodsDiscount) || 0);
  if (!coupon || isFreeShippingCouponType(coupon.type) || goodsDiscount <= 0) {
    return null;
  }
  // A whole-cart coupon reaches every line; only a scoped one — the kind that
  // records `vendorShares` — needs its scope read back.
  const scoped = Boolean(
    coupon.vendorShares && Object.keys(coupon.vendorShares).length > 0,
  );
  const known = coupon.eligibleProductIds;
  const eligibility = !scoped
    ? lines.map(() => true)
    : known
    ? lines.map((line) => known.includes(String(line.productId)))
    : await resolveCouponLineEligibility(
        coupon.couponId,
        lines.map((line) => ({
          productId: line.productId,
          vendorId: line.vendorId || undefined,
        })),
      );
  return splitCouponAcrossLines(
    lines.map((line, index) => ({
      price: line.price,
      quantity: line.quantity,
      vendorId: line.vendorId,
      eligible: eligibility[index],
      quoted: line.quoted,
    })),
    { goodsDiscount, vendorShares: scoped ? coupon.vendorShares : null },
    params.currency,
  );
}

export type CouponDocument = NonNullable<Awaited<ReturnType<typeof Coupon.findOne>>>;

export async function validateAndCalculateCoupon(
  params: ValidateCouponParams,
): Promise<ValidatedCouponResult> {
  const code = params.code.trim().toUpperCase();
  if (!code) {
    throw new ValidationError({ code: ["Coupon code is required"] });
  }

  const coupon = await Coupon.findOne({ code });
  if (!coupon) {
    throw new CouponRefusedError("NOT_FOUND", "Invalid coupon code");
  }
  await assertCouponOpenToShopper(coupon, params);
  return calculateCouponForCart(coupon, params);
}

/**
 * The rules no cart decides: the coupon is on, has started, has not ended,
 * has uses left, and this shopper (by account, else by email) has not used
 * up their share. Throws `CouponRefusedError`.
 */
export async function assertCouponOpenToShopper(
  coupon: Pick<
    CouponDocument,
    | "code"
    | "status"
    | "startDate"
    | "endDate"
    | "usageLimit"
    | "usedCount"
    | "perUserLimit"
    | "firstOrderOnly"
  > &
    Partial<Pick<CouponDocument, "_id" | "restrictedToEmail" | "restrictedToUserId" | "source" | "affiliateId">>,
  params: Pick<ValidateCouponParams, "userId" | "email">,
): Promise<void> {
  // A code made for one shopper reads as no code at all to anyone else: it
  // must not confirm that the offer, or the shopper it was for, exists.
  if (!(await shopperMayUseRestrictedCoupon(coupon, params))) {
    throw new CouponRefusedError("NOT_FOUND", "Invalid coupon code");
  }

  // An affiliate's own code works for their audience, never for themselves.
  // Signed in as its owner, they are told so — they know whose code it is.
  // Matched only by a guest email, the wording stays "invalid code", so typing
  // someone's email beside a code tells nobody whose code it is.
  if (coupon.source === COUPON_SOURCE.AFFILIATE && coupon.affiliateId) {
    const own = await affiliatesOwnCouponMatch(coupon.affiliateId, params);
    if (own === "account") {
      throw new CouponRefusedError(
        "NOT_FOUND",
        "This is your own affiliate code. Share it with your audience; it can't be used on your own orders.",
      );
    }
    if (own === "email") throw new CouponRefusedError("NOT_FOUND", "Invalid coupon code");
  }

  if (coupon.status === CouponStatus.EXPIRED) {
    throw new CouponRefusedError("EXPIRED", "This coupon is no longer active");
  }
  if (coupon.status !== CouponStatus.ACTIVE) {
    throw new CouponRefusedError("NOT_ACTIVE", "This coupon is no longer active");
  }

  const now = new Date();
  if (coupon.startDate > now) {
    throw new CouponRefusedError("NOT_STARTED", "This coupon is not yet valid", {
      startsAt: coupon.startDate,
    });
  }
  // An affiliate's own code (no `endDate`, P4-1) never expires by date.
  if (coupon.endDate && coupon.endDate < now) {
    throw new CouponRefusedError("EXPIRED", "This coupon has expired");
  }

  if (coupon.usageLimit && coupon.usedCount >= coupon.usageLimit) {
    throw new CouponRefusedError(
      "USAGE_LIMIT_REACHED",
      "This coupon has reached its usage limit",
    );
  }

  const guestEmail = params.email?.trim().toLowerCase();
  const shopper = [
    ...(params.userId ? [{ customerId: params.userId }] : []),
    ...(guestEmail ? [{ guestEmail }] : []),
  ];
  if (coupon.perUserLimit && shopper.length > 0) {
    // Orders that took a use of the coupon and still stand. A use is taken
    // when the order commits — at creation for cash on delivery and pay-later,
    // at capture for a gateway — so an unpaid gateway attempt never locks the
    // shopper out of retrying. Counting only PAID orders let a COD shopper,
    // whose order stays pending until the courier collects, use a
    // once-per-customer coupon on every order; and a guest, with no account
    // id, was never counted at all.
    const userUsageCount = await Order.countDocuments({
      $or: shopper,
      "coupon.code": coupon.code,
      ...(coupon._id ? { $and: [{ $or: [{ "coupon.couponId": coupon._id }, { "coupon.couponId": { $exists: false } }] }] } : {}),
      "coupon.usageIncremented": true,
      status: { $ne: ORDER_STATUS.CANCELLED },
      paymentStatus: { $ne: PAYMENT_STATUS.REFUNDED },
    });
    if (userUsageCount >= coupon.perUserLimit) {
      throw new CouponRefusedError("ALREADY_USED", "You have already used this coupon");
    }
  }

  if (coupon.firstOrderOnly && (await hasEarlierPaidOrder({ userId: params.userId, email: guestEmail }))) {
    throw new CouponRefusedError("NOT_NEW_CUSTOMER", "This code is for new customers only");
  }
}

/**
 * Whether this shopper — by account, or by the normalized email their cart
 * carries — has an earlier order that was paid (even if since refunded) and
 * never cancelled. The general rule behind a coupon's `firstOrderOnly`, and
 * — for now — the simple "new customer" check `/api/referral/claim` makes
 * before it creates a Referral (P2-2's `isNewCustomer` replaces that one
 * call with a richer check; this function keeps its own name and stays the
 * one the coupon engine uses either way).
 */
export async function hasEarlierPaidOrder(params: {
  userId?: string | null;
  /** Already lower-cased, or raw — normalized here either way. */
  email?: string | null;
}): Promise<boolean> {
  const userId = normalizeObjectId(params.userId || undefined);
  const guestEmail = params.email?.trim().toLowerCase() || null;
  const shopper = [
    ...(userId ? [{ customerId: userId }] : []),
    ...(guestEmail ? [{ guestEmail }] : []),
  ];
  if (shopper.length === 0) return false;

  return Boolean(
    await Order.exists({
      $or: shopper,
      status: { $ne: ORDER_STATUS.CANCELLED },
      paymentStatus: {
        $in: [
          PAYMENT_STATUS.PAID,
          PAYMENT_STATUS.PARTIALLY_PAID,
          PAYMENT_STATUS.REFUNDED,
          PAYMENT_STATUS.PARTIALLY_REFUNDED,
        ],
      },
    }),
  );
}

/**
 * Whether this shopper may use a code made for one shopper only (a vendor's
 * offer on an abandoned checkout): their account, or the email they check
 * out with, has to be the one it was made for.
 *
 * A caller that knows neither — the checkout page's preview, before a guest
 * has typed an email — is let through: placing the order always carries the
 * checkout email (`prepare-checkout`, `stripe-card-intent`), and that is where
 * the code is refused for anyone else. A signed-in shopper known only by
 * account is matched by that account's email as well.
 */
async function shopperMayUseRestrictedCoupon(
  coupon: Partial<Pick<CouponDocument, "restrictedToEmail" | "restrictedToUserId">>,
  params: Pick<ValidateCouponParams, "userId" | "email">,
): Promise<boolean> {
  const restrictedEmail = coupon.restrictedToEmail?.trim().toLowerCase() || "";
  const restrictedUserId = coupon.restrictedToUserId
    ? String(coupon.restrictedToUserId)
    : "";
  if (!restrictedEmail && !restrictedUserId) return true;

  const email = params.email?.trim().toLowerCase() || "";
  const userId = params.userId ? String(params.userId) : "";
  if (!email && !userId) return true;

  if (restrictedUserId && userId === restrictedUserId) return true;
  if (restrictedEmail && email === restrictedEmail) return true;
  if (restrictedEmail && userId && !email && Types.ObjectId.isValid(userId)) {
    const user = await User.findById(userId)
      .select("email")
      .lean<{ email?: string } | null>();
    return user?.email?.trim().toLowerCase() === restrictedEmail;
  }
  return false;
}

/**
 * Whether this shopper IS the affiliate the coupon belongs to — by account,
 * or by the email their cart carries matching the affiliate's own account
 * email. The inverse of `shopperMayUseRestrictedCoupon`'s "only this
 * shopper" rule: here one shopper, and only one, is turned away.
 */
/** How the shopper is the code's own affiliate: signed in as them, by their email, or not at all. */
async function affiliatesOwnCouponMatch(
  affiliateId: unknown,
  params: Pick<ValidateCouponParams, "userId" | "email">,
): Promise<"account" | "email" | null> {
  const affiliate = await Affiliate.findById(affiliateId)
    .select("userId")
    .lean<{ userId?: unknown } | null>();
  if (!affiliate?.userId) return null;

  if (params.userId && String(params.userId) === String(affiliate.userId)) {
    return "account";
  }

  const guestEmail = params.email?.trim().toLowerCase();
  if (!guestEmail) return null;
  const owner = await User.findById(affiliate.userId)
    .select("email")
    .lean<{ email?: string } | null>();
  return owner?.email?.trim().toLowerCase() === guestEmail ? "email" : null;
}

/**
 * What the coupon takes off this cart, once `assertCouponOpenToShopper` has
 * passed: its minimum, its scope, a quoted price, the delivery it pays for.
 * Throws `CouponRefusedError`.
 */
export async function calculateCouponForCart(
  coupon: CouponDocument,
  params: Omit<ValidateCouponParams, "code">,
): Promise<ValidatedCouponResult> {
  if (Object.keys(couponRuleErrors(coupon)).length) throw new CouponRefusedError("NOT_ACTIVE", "This coupon's rules need review before it can be used");
  if (coupon.minOrderAmount && params.subtotal < coupon.minOrderAmount) {
    throw new CouponRefusedError(
      "MINIMUM_NOT_MET",
      `Minimum order amount is ${formatCurrency(
        coupon.minOrderAmount,
        params.currency || "USD",
      )}`,
      {
        minOrderAmount: coupon.minOrderAmount,
        shortBy: coupon.minOrderAmount - params.subtotal,
      },
    );
  }

  const cartItems = await enrichMissingProductRefs(params.cartItems);

  let applicableAmount = params.subtotal;
  // What each vendor's eligible lines are worth, filled only for a scoped coupon.
  const applicableByVendor = new Map<string, number>();
  const eligibleProductIds = new Set<string>();
  const couponVendorId = normalizeObjectId(
    String((coupon as { vendorId?: unknown }).vendorId || ""),
  );
  const hasProductOrCategoryScope = Boolean(
    coupon.applicableProducts?.length || coupon.applicableCategories?.length,
  );
  // A cart holding a quoted line is discounted as if the coupon were scoped
  // to everything else, so the discount and its record (vendorShares,
  // eligibleProductIds) both leave the negotiated price out.
  const hasQuotedLine = cartItems.some((item) => item.quoted);
  if (
    couponVendorId ||
    hasProductOrCategoryScope ||
    coupon.excludedProducts?.length ||
    hasQuotedLine
  ) {
    applicableAmount = cartItems.reduce((sum, item) => {
      if (item.quoted || !isCartLineInCouponScope(coupon, item)) return sum;

      const itemVendorId = normalizeObjectId(item.vendorId);
      const itemProductId = normalizeObjectId(item.productId);
      if (itemProductId) eligibleProductIds.add(itemProductId);
      const lineAmount = item.price * item.quantity;
      const vendorKey = itemVendorId || "";
      applicableByVendor.set(
        vendorKey,
        (applicableByVendor.get(vendorKey) || 0) + lineAmount,
      );
      return sum + lineAmount;
    }, 0);
  }

  if (applicableAmount <= 0) {
    throw hasQuotedLine && cartItems.every((item) => item.quoted)
      ? new CouponRefusedError("QUOTED_PRICE", "A discount code can't be used on a quoted price")
      : new CouponRefusedError(
          "NOT_FOR_THIS_CART",
          "This coupon is not applicable to items in your cart",
        );
  }

  const couponType = resolveCouponType(coupon) as CouponType;
  const discountTarget = couponType === CouponType.FREE_SHIPPING
    ? "shipping"
    : "subtotal";

  let discount = 0;
  // Which consignments' delivery this coupon actually pays for.
  let shippingShares: Record<string, number> | undefined;
  if (couponType === CouponType.FREE_SHIPPING && params.shippingUnknown) {
    // Judged on everything but the delivery, which checkout prices.
    discount = 0;
  } else if (couponType === CouponType.FREE_SHIPPING) {
    const shippingCost = Math.max(0, Number(params.shippingCost ?? 0));
    if (shippingCost <= 0) {
      throw new CouponRefusedError(
        "SHIPPING_ALREADY_FREE",
        "Shipping is already free for this order",
        {},
        false,
      );
    }
    const byVendor = params.shippingByVendor;
    if (couponVendorId && byVendor) {
      // A seller's own coupon covers their own delivery and no one else's.
      const own = Math.max(0, Number(byVendor[couponVendorId] || 0));
      if (own <= 0) {
        throw new CouponRefusedError(
          "NO_SELLER_DELIVERY",
          "This coupon covers this seller's delivery, and there is none to discount",
          {},
          false,
        );
      }
      discount = Math.min(own, shippingCost);
      shippingShares = { [couponVendorId]: discount };
    } else {
      discount = shippingCost;
      if (byVendor) {
        shippingShares = Object.fromEntries(
          Object.entries(byVendor).map(([vendorId, cost]) => [
            vendorId,
            Math.max(0, Number(cost) || 0),
          ]),
        );
      }
    }
  } else if (couponType === CouponType.PERCENTAGE) {
    discount = (applicableAmount * coupon.value) / 100;
  } else {
    discount = coupon.value;
  }

  if (coupon.maxDiscount && discount > coupon.maxDiscount) {
    discount = coupon.maxDiscount;
  }
  if (discountTarget === "subtotal" && discount > applicableAmount) {
    discount = applicableAmount;
  }

  const roundedDiscount = params.currency
    ? quantizeToCurrency(discount, params.currency)
    : roundMoney(discount);
  return {
    couponId: String(coupon._id),
    code: coupon.code,
    type: couponType,
    value: coupon.value,
    discount: roundedDiscount,
    fundedBy: resolveCouponFundedBy(coupon),
    // Rescaled if a cap brought the discount below what the delivery cost, so
    // the parts always add back up to what comes off the order.
    ...(shippingShares
      ? {
          shippingShares: splitCouponDiscount(
            roundedDiscount,
            shippingShares,
            params.currency,
          ),
        }
      : {}),
    ...(couponType === CouponType.FREE_SHIPPING && couponVendorId
      ? { shippingVendorId: couponVendorId }
      : {}),
    ...(discountTarget === "subtotal" && applicableByVendor.size > 0
      ? {
          vendorShares: splitCouponDiscount(
            roundedDiscount,
            Object.fromEntries(applicableByVendor),
            params.currency,
          ),
          eligibleProductIds: [...eligibleProductIds],
        }
      : {}),
    discountTarget,
    maxDiscount:
      typeof coupon.maxDiscount === "number" ? coupon.maxDiscount : undefined,
    description: coupon.description,
    source: (coupon as { source?: string }).source,
    affiliateId: (coupon as { affiliateId?: unknown }).affiliateId
      ? String((coupon as { affiliateId?: unknown }).affiliateId)
      : undefined,
    trackingCodeId: (coupon as { trackingCodeId?: unknown }).trackingCodeId
      ? String((coupon as { trackingCodeId?: unknown }).trackingCodeId)
      : undefined,
  };
}

/**
 * Who pays for a coupon's goods discount. A vendor's own coupon is always the
 * vendor's; a store coupon is the store's unless it says the sellers pay.
 */
export function resolveCouponFundedBy(coupon: {
  vendorId?: unknown;
  fundedBy?: string | null;
}): "platform" | "vendor" {
  if (coupon.vendorId) return "vendor";
  return coupon.fundedBy === "vendor" ? "vendor" : "platform";
}

export {
  applyCouponUsageForOrder, reverseCouponUsageForOrder, couponHoldKey,
  holdCouponUse, takeCouponUse, releaseCouponUse, bindCouponUse,
  releaseCouponReservation, CouponUseUnavailableError,
} from "@/lib/catalog/coupon-usage";

/**
 * Split a coupon's goods discount across vendors in proportion to `weights`,
 * to the cent, so the shares add back up exactly to `discount`. The cent left
 * by rounding goes to the vendor with the most at stake.
 *
 * Also how a share recorded against one discount is rescaled when checkout
 * caps the discount lower (a cart worth less than the coupon).
 */
export function splitCouponDiscount(
  discount: number,
  weights: Record<string, number>,
  /**
   * The store currency. Shares are floored to its smallest unit, so a
   * zero-decimal currency gets whole units — split to the cent, 1001 XOF over
   * three sellers left 333.66 on each, which the ledger rounded to 334 apiece
   * and booked one franc of promotion nobody gave. Omitted, cents as before.
   */
  currency?: string | null,
): Record<string, number> {
  const entries = Object.entries(weights).filter(([, weight]) => weight > 0);
  const totalWeight = entries.reduce((sum, [, weight]) => sum + weight, 0);
  if (!(discount > 0) || totalWeight <= 0) return {};

  const factor = currency ? 10 ** currencyPriceScale(currency) : 100;
  const round = (value: number) =>
    currency ? quantizeToCurrency(value, currency) : roundMoney(value);
  const target = round(discount);
  const shares: Record<string, number> = {};
  let assigned = 0;
  for (const [vendorId, weight] of entries) {
    // A hair of slack before flooring, so float noise (3.0000000001 units
    // stored as 2.9999999999) does not lose a whole unit.
    const share =
      Math.floor(((target * weight) / totalWeight) * factor + 1e-9) / factor;
    shares[vendorId] = share;
    assigned += share;
  }
  const remainder = round(target - assigned);
  if (remainder !== 0) {
    const [largest] = [...entries].sort((a, b) => b[1] - a[1])[0];
    shares[largest] = round(shares[largest] + remainder);
  }
  return shares;
}
