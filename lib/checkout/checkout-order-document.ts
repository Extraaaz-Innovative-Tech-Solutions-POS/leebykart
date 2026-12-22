import "server-only";
import { Cart } from "@/models";
import { ValidationError } from "@/lib/api/errors";
import { getSettings } from "@/models/settings.model";
import { loyaltyVendorFundingRule } from "@/lib/loyalty/vendor-funding";
import { ORDER_STATUS } from "@/config/app.config";
import type { OrderCheckoutField } from "@/types";
import {
  getPreorderReleaseDateForOrder,
  PREORDER_ITEM_STATUS,
  PURCHASE_TYPE,
} from "@/lib/orders/preorders";
import { persistOrderFromDocument } from "@/lib/orders/persist-order";
import { allocateOrderCodAdvance } from "@/lib/payments/cod-advance-allocation";
import type { codAdvanceSnapshot } from "@/lib/checkout/cod-advance-checkout";
import {
  couponVendorKey,
  remapVendorShares,
} from "@/lib/orders/coupon-line-split";
import { DEFAULT_VENDOR_COMMISSION_RATE } from "@/lib/orders/order-settings";
import { returnTermsForNewOrder } from "@/lib/returns/return-policy";
import { returnRuleCollections } from "@/lib/returns/final-sale-lines";
import {
  finalSaleCollectionIdsOf,
  isFinalSaleProduct,
} from "@/lib/returns/final-sale";
import {
  productReturnWindowDays,
  returnWindowOverridesOf,
} from "@/lib/returns/return-window";
import { resolveCouponLineDiscounts } from "@/lib/catalog/coupons";
import { allocateSubOrderShipping } from "@/lib/checkout/checkout-shipping";
import { isFreeShippingCouponType } from "@/lib/catalog/discounts";
import {
  preorderOutstandingAfterCoupon,
  type PreorderSplitLine,
} from "@/lib/orders/preorder-coupon-split";
import { lineTaxGetters } from "@/lib/tax/checkout-tax";
import {
  buildVendorSubOrders,
  getOrderItemVendorId,
  groupItemsByOrderVendor,
  resolveOrderVendorContext,
  type SubOrderVendor,
} from "@/lib/orders/order-vendors";
import { resolveOrderItemCost } from "@/lib/products/item-cost";
import {
  orderLineVariantSnapshot,
  type OrderLineProductSource,
  type OrderLineVariantSource,
} from "@/lib/orders/order-line-variant";
import {
  buildOrderItemCustomsSnapshot,
  type ProductShippingData,
  type VariantShippingData,
} from "@/lib/catalog/product-shipping";
import type { PickupFulfillmentSnapshot } from "@/lib/checkout/checkout-pickup";
import { linkStoreCreditHold } from "@/lib/store-credit/store-credit";
import { applyTipToSubOrders } from "@/lib/delivery/tip-checkout";
import {
  applyServiceFeeToSubOrders,
  feeLineOf,
  type PricedServiceFee,
} from "@/lib/checkout/service-fee";
import type { OrderAttribution } from "@/types";
import {
  orderQuantityPolicySnapshot,
  type OrderQuantityPolicySource,
} from "@/lib/products/order-quantity-policy";

/**
 * The order a checkout writes, as a value and as a write: the cart line it is
 * built from, the document every checkout path places (or a checkout attempt
 * stores until the money arrives), and the claim that keeps one cart from
 * being placed twice. Shared by the checkout's own branches
 * (app/api/payments/checkout/route.ts) and lib/checkout/place-cod-order.ts.
 */

export interface CheckoutCartItem {
  productId: {
    _id: string;
    name: string;
    price: number;
    /** Unit cost read at checkout; undefined means no cost was recorded. */
    cost?: number | null;
    images?: string[];
    vendorId: string | { _id: string };
    sku?: string;
    slug?: string;
    shipping?: ProductShippingData;
    /** Read with `options` for the line's variant snapshot (`orderLineVariantSnapshot`). */
    comparePrice?: number | null;
    options?: OrderLineProductSource["options"];
    variants?: Array<
      VariantShippingData &
        Omit<OrderLineVariantSource, "_id"> & {
          _id: { toString: () => string };
          cost?: number | null;
          finalSale?: boolean;
        }
    >;
    /**
     * Read to mark the order line final sale — see lib/returns/final-sale.ts —
     * and to give it its own return window (lib/returns/return-window.ts).
     */
    returns?: { finalSale?: boolean; windowDays?: number | null };
    collectionIds?: unknown[];
    /** The quantity rule the line was held to, kept on the order line. */
    orderQuantityPolicy?: OrderQuantityPolicySource["orderQuantityPolicy"];
  };
  variantId?: string;
  quantity: number;
  price: number;
  /**
   * The quote offer this line is priced by, re-resolved from the shopper's
   * account on every checkout rather than trusted off the cart document.
   */
  quoteId?: string;
  purchaseType?: string;
  preorderReleaseDate?: Date;
  preorderMessage?: string;
  preorderPaymentMode?: "full" | "deposit" | "pay_later";
  preorderDepositAmount?: number;
  preorderOutstandingAmount?: number;
  preorderSupplierEta?: Date;
  preorderBatchName?: string;
}

/** A cart line, as the coupon split over a pre-order balance reads it. */
export function preorderSplitLines(items: CheckoutCartItem[]): PreorderSplitLine[] {
  return items.map((item) => {
    const vendor = item.productId.vendorId;
    return {
      price: item.price,
      quantity: item.quantity,
      quoted: Boolean(item.quoteId),
      purchaseType: item.purchaseType,
      preorderOutstandingAmount: item.preorderOutstandingAmount,
      vendorId: vendor ? String(typeof vendor === "object" ? vendor._id : vendor) : null,
      productId: String(item.productId._id),
    };
  });
}

export type CheckoutShippingAddress = {
  fullName: string;
  firstName?: string;
  lastName?: string;
  street: string;
  apartment?: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  phone?: string;
  /** The delivery pin the shopper dropped on the map (module spec §11). */
  pin?: { lat: number; lng: number };
};

/**
 * One order per cart on the paths that write the order before any gateway is
 * involved — cash on delivery, store credit, pay-later. Nothing is charged
 * there, so nothing stops a second click: a double submit placed the cart
 * twice, took its stock twice, and let both orders count the same store
 * credit hold. A claim left by a crashed request goes stale.
 */
export async function claimCartForOrder(cartId: unknown): Promise<() => Promise<void>> {
  const claimed = await Cart.findOneAndUpdate(
    {
      _id: cartId,
      "items.0": { $exists: true },
      $or: [
        { checkoutClaimedAt: null },
        { checkoutClaimedAt: { $exists: false } },
        { checkoutClaimedAt: { $lt: new Date(Date.now() - 30_000) } },
      ],
    },
    { $set: { checkoutClaimedAt: new Date() } },
  ).lean();
  if (!claimed) {
    throw new ValidationError("This order is already being placed. Please wait a moment.");
  }
  return () =>
    Cart.updateOne({ _id: cartId }, { $unset: { checkoutClaimedAt: "" } })
      .then(() => undefined)
      .catch((err) => console.error("Failed to release a checkout claim:", err));
}

/**
 * Everything the order IS, priced and agreed, with nothing written.
 *
 * Two callers want this: the paths that place an order straight away (cash on
 * delivery, pay-later, and every gateway not yet switched over), and the
 * checkout-attempt path, which stores the very same document on an attempt
 * while the shopper is away at the gateway and turns it into an order only
 * once the money has arrived.
 */
export async function buildOrderDocument(params: {
  customerId: string;
  /** Email the shopper entered at checkout — set only for guest orders. */
  guestEmail?: string;
  items: CheckoutCartItem[];
  shippingAddress: CheckoutShippingAddress;
  billingAddress: CheckoutShippingAddress;
  paymentMethod: string;
  paymentStatus: string;
  subtotal: number;
  discount: number;
  shippingCost: number;
  tax: number;
  total: number;
  /**
   * The rider tip inside `total` (module spec §10): split across the
   * consignments a store rider carries, and never part of the subtotal, tax,
   * discount or any seller's earnings. Absent means none.
   */
  tip?: number;
  /**
   * The store's service fee as priced for this checkout
   * (lib/checkout/service-fee.ts), inside `total`. Recorded as the order's
   * fee line and split over its consignments; never a seller's.
   */
  serviceFee?: PricedServiceFee | null;
  stripeSessionId?: string;
  stripePaymentIntentId?: string;
  paypalOrderId?: string;
  razorpayOrderId?: string;
  /** Which cart this gateway attempt came from, and what it was for. */
  checkoutCartId?: unknown;
  checkoutFingerprint?: string;
  inventoryReservationSourceId?: string;
  /** The gateway's payment page, kept so a retry can send the shopper back to it. */
  gatewayCheckoutUrl?: string;
  paystackReference?: string;
  pesapalOrderTrackingId?: string;
  pesapalMerchantReference?: string;
  iotecTransactionId?: string;
  iotecExternalId?: string;
  orangeMoneyOrderId?: string;
  mtnMomoReferenceId?: string;
  mtnMomoPhone?: string;
  sslcommerzTranId?: string;
  sslcommerzSessionKey?: string;
  paymateTranId?: string;
  bkashPaymentId?: string;
  bkashMerchantInvoiceNumber?: string;
  coupon?: {
    code: string;
    type: string;
    value: number;
    couponId: string;
    reservationId?: string;
    /** A scoped coupon's discount by vendor, recorded on each consignment. */
    vendorShares?: Record<string, number>;
    /** The products a scoped coupon applied to — see `preorderOutstandingAfterCoupon`. */
    eligibleProductIds?: string[];
    /** A free-shipping coupon's discount by the vendor whose delivery it paid. */
    shippingShares?: Record<string, number>;
    /** Who pays for the goods discount, frozen onto the order. */
    fundedBy?: "platform" | "vendor";
  };
  /** The coupon's use was already taken for this order (`takeCouponUse`). */
  couponUseTaken?: boolean;
  isMultiVendorEnabled: boolean;
  /** The consignments' vendor records, when the caller started the read. */
  subOrderVendors?: Promise<SubOrderVendor[]>;
  orderPrefix?: string;
  currency?: string;
  /** True when no item on the order needs physical shipping. */
  digitalOnly?: boolean;
  /** The card-on-file agreement, when this order leaves a balance owing. */
  preorderMandateText?: string;
  /** The Stripe PaymentMethod kept for that balance, if one was collected. */
  preorderSavedPaymentMethodId?: string;
  /** The Stripe Customer that card was saved against. */
  stripeCustomerId?: string;
  shippingMethod?: {
    name?: string;
    optionId?: string;
    minDays?: number;
    maxDays?: number;
  };
  customs?: {
    dutyAmount: number;
    dutyMode?: "DDP" | "DDU";
    international?: boolean;
    collectedAtCheckout?: boolean;
  };
  vendorShippingCosts?: Map<
    string,
    {
      cost: number;
      method: { name?: string; optionId?: string; minDays?: number; maxDays?: number };
    }
  >;
  fulfillment?: PickupFulfillmentSnapshot;
  /** The shopper's order note, when the store asks for one. */
  customerNote?: string;
  /** Answers to the store's own checkout fields. */
  checkoutFields?: OrderCheckoutField[];
  /** The phone the shopper asked to be reached on. */
  contactPhone?: string;
  /** Store credit that pays part or all of the order, and its hold (R8). */
  storeCredit?: { applied: number; holdKey: string; state: "held" | "spent" };
  /** When an order written already paid was paid. */
  paidAt?: Date;
  /** The shopper app's scoped Idempotency-Key that placed it. */
  idempotencyKey?: string;
  /**
   * The `/r/CODE` click this order credits, resolved once at checkout
   * (`pickAttribution`). Absent for every caller that never resolves one —
   * POS, admin, manual and biz orders chief among them. `null` is what
   * `CheckoutDraft.attribution` carries for "resolved, and there wasn't
   * one" (no cookie, an expired one, an unknown or disabled code) — a
   * self-purchase is not this; it still carries a snapshot, just with no
   * `affiliateId`. Accepted here as `null` too so every caller can pass
   * the draft's value straight through.
   */
  attribution?: OrderAttribution | null;
  /**
   * Cash on delivery with part paid online now (lib/payments/cod-advance.ts):
   * the advance as the order records it. Split here over the consignments by
   * what each door would collect, so each courier asks for its own balance.
   */
  codAdvance?: ReturnType<typeof codAdvanceSnapshot> | null;
}) {
  if (params.coupon?.reservationId) {
    const { bindCouponUse } = await import("@/lib/catalog/coupon-usage");
    await bindCouponUse(params.coupon.reservationId);
  }
  const {
    customerId,
    guestEmail,
    items,
    shippingAddress,
    billingAddress,
    paymentMethod,
    paymentStatus,
    subtotal,
    discount,
    shippingCost,
    tax,
    total,
    tip,
    serviceFee,
    stripeSessionId,
    stripePaymentIntentId,
    paypalOrderId,
    razorpayOrderId,
    checkoutCartId,
    checkoutFingerprint,
    gatewayCheckoutUrl,
    paystackReference,
    pesapalOrderTrackingId,
    pesapalMerchantReference,
    iotecTransactionId,
    iotecExternalId,
    orangeMoneyOrderId,
    mtnMomoReferenceId,
    mtnMomoPhone,
    sslcommerzTranId,
    sslcommerzSessionKey,
    paymateTranId,
    bkashPaymentId,
    bkashMerchantInvoiceNumber,
    coupon,
    couponUseTaken,
    isMultiVendorEnabled,
    currency,
    digitalOnly,
    shippingMethod,
    customs,
    vendorShippingCosts,
    fulfillment,
    customerNote,
    checkoutFields,
    contactPhone,
    attribution,
  } = params;

  // Each line's balance after the coupon — see `preorderOutstandingAfterCoupon`.
  // A free-shipping coupon discounts delivery, never goods.
  const adjustedOutstanding = preorderOutstandingAfterCoupon(
    preorderSplitLines(items),
    {
      goodsDiscount: isFreeShippingCouponType(coupon?.type) ? 0 : discount,
      vendorShares: coupon?.vendorShares,
      eligibleProductIds: coupon?.eligibleProductIds,
    },
    currency || "USD",
  );
  const outstandingByLine = new Map<CheckoutCartItem, number>(
    items.map((item, index) => [item, adjustedOutstanding[index] ?? 0]),
  );
  const outstandingOf = (item: CheckoutCartItem) =>
    item.purchaseType === PURCHASE_TYPE.PREORDER
      ? outstandingByLine.get(item) ?? item.preorderOutstandingAmount
      : item.preorderOutstandingAmount;

  // Each line's share of the coupon, so a return of one line gives back what
  // that line sold for — see `splitCouponAcrossLines`.
  const couponLineShares = await resolveCouponLineDiscounts({
    coupon,
    goodsDiscount: isFreeShippingCouponType(coupon?.type) ? 0 : discount,
    lines: items.map((item) => ({
      productId: String(item.productId._id),
      vendorId: couponVendorKey(item.productId.vendorId),
      price: item.price,
      quantity: item.quantity,
      quoted: Boolean(item.quoteId),
    })),
    currency: currency || "USD",
  });
  const couponShareByLine = new Map<CheckoutCartItem, number | undefined>(
    items.map((item, index) => [item, couponLineShares?.[index]]),
  );
  // The variant as the shopper bought it, on the order line and its
  // consignment's line alike.
  const variantSnapshotByLine = new Map(
    items.map((item) => [item, orderLineVariantSnapshot(item.productId, item.variantId)]),
  );

  const vendorContext = await resolveOrderVendorContext({
    isMultiVendorEnabled,
  });
  const vendorGroups = groupItemsByOrderVendor(
    items,
    vendorContext,
    (item) => item.productId.vendorId,
  );
  const hasPreorder = items.some(
    (item) => item.purchaseType === PURCHASE_TYPE.PREORDER,
  );
  const initialOrderStatus = hasPreorder
    ? ORDER_STATUS.PREORDERED
    : ORDER_STATUS.PENDING;
  // `getSettings` is React-cached, so this rides the same read the request has
  // already done rather than threading one more param through every caller.
  const orderSettings = await getSettings();
  // The automated collections the return settings name, which a product joins
  // by their rules and never lists itself — read fresh for the order, and
  // alongside the consignments rather than before them. A store without such
  // a collection reads nothing.
  const ruleCollectionsRead = returnRuleCollections(
    items.map((item) => String(item.productId._id)),
    orderSettings,
  );
  ruleCollectionsRead.catch(() => undefined);
  // Lines taxed at their own rates record the tax they carried, so a return
  // of one hands back exactly its tax (lib/tax/checkout-tax.ts).
  const taxGetters = await lineTaxGetters(items, {
    line: (item) => ({
      productId: item.productId._id,
      vendorId: couponVendorKey(item.productId.vendorId),
      price: item.price,
      quantity: item.quantity,
    }),
    couponShare: couponLineShares ? (item) => couponShareByLine.get(item) : null,
    goodsDiscount: isFreeShippingCouponType(coupon?.type) ? 0 : discount,
    tax,
    storeRate: orderSettings.orders?.taxRate ?? 0,
    currency: currency || "USD",
  });
  const subOrders = await buildVendorSubOrders(vendorGroups, {
    ...taxGetters,
    vendors: params.subOrderVendors,
    codCollectedByDefault: orderSettings.shipping?.codCollectedBy,
    currency: orderSettings.general?.defaultCurrency || "USD",
    // A seller who opted in to funding loyalty points has their share frozen
    // onto their consignment (lib/loyalty/vendor-funding.ts).
    loyaltyFunding: loyaltyVendorFundingRule(orderSettings.orders),
    // Keyed by the consignments the order is split into — see
    // `remapVendorShares`.
    couponDiscountByVendor: remapVendorShares(
      params.coupon?.vendorShares,
      items.map((item) => ({
        from: couponVendorKey(item.productId.vendorId),
        to: getOrderItemVendorId(item.productId.vendorId, vendorContext),
      })),
      orderSettings.general?.defaultCurrency || "USD",
    ),
    getProductId: (item) => item.productId._id,
    getVariantId: (item) => item.variantId,
    getName: (item) => item.productId.name,
    getSku: (item) => item.productId.sku,
    getQuantity: (item) => item.quantity,
    getPrice: (item) => item.price,
    getCost: (item) =>
      resolveOrderItemCost({
        product: item.productId,
        variantId: item.variantId,
      }),
    getImage: (item) => item.productId.images?.[0],
    getPurchaseType: (item) => item.purchaseType || PURCHASE_TYPE.STANDARD,
    getPreorderReleaseDate: (item) => item.preorderReleaseDate,
    getPreorderMessage: (item) => item.preorderMessage,
    getPreorderStatus: (item) =>
      item.purchaseType === PURCHASE_TYPE.PREORDER
        ? PREORDER_ITEM_STATUS.RESERVED
        : undefined,
    getPreorderPaymentMode: (item) => item.preorderPaymentMode,
    getPreorderDepositAmount: (item) => item.preorderDepositAmount,
    getPreorderOutstandingAmount: (item) => outstandingOf(item),
    getPreorderSupplierEta: (item) => item.preorderSupplierEta,
    getPreorderBatchName: (item) => item.preorderBatchName,
    getCouponDiscount: (item) => couponShareByLine.get(item),
    getVariantSnapshot: (item) => variantSnapshotByLine.get(item) ?? {},
    getCustoms: (item) => {
      const variant = item.variantId
        ? item.productId.variants?.find(
            (candidate) =>
              candidate._id.toString() === String(item.variantId),
          )
        : undefined;
      return buildOrderItemCustomsSnapshot({
        productShipping: item.productId.shipping,
        variantShipping: variant,
      });
    },
    // The store's configured rate, as every other order path passes. Left out,
    // a vendor with no cached rate paid the built-in 10% here and the settings
    // rate at POS.
    fallbackCommissionPercent:
      orderSettings.orders?.commission?.vendorRate ??
      DEFAULT_VENDOR_COMMISSION_RATE,
    status: initialOrderStatus,
  });

  // Allocate shipping to each sub-order (per-vendor map, or the whole cost to
  // the sole sub-order for single shipments). Shared with the Stripe paths.
  allocateSubOrderShipping(
    subOrders as Array<{
      vendorId: { toString: () => string };
      shippingCost?: number;
      shippingDiscount?: number;
      shippingMethod?: unknown;
    }>,
    {
      vendorShippingCosts: vendorShippingCosts ?? new Map(),
      orderShippingCost: shippingCost,
      orderShippingMethod: shippingMethod,
      shippingDiscountByVendor: params.coupon?.shippingShares,
      currency: currency || "USD",
    },
  );
  if (fulfillment?.method === "pickup") {
    const pickupSubOrder = subOrders.find(
      (subOrder) =>
        subOrder.vendorId.toString() === fulfillment.pickup.vendorId,
    ) as (typeof subOrders)[number] & { fulfillment?: PickupFulfillmentSnapshot };
    if (pickupSubOrder) pickupSubOrder.fulfillment = fulfillment;
  }
  // The rider tip goes onto the consignments a store rider will carry, equally.
  const tipAmount = Math.max(0, Number(tip) || 0);
  await applyTipToSubOrders(
    subOrders as Array<{ vendorId: unknown; tip?: number; fulfillment?: { method?: string | null } | null }>,
    tipAmount,
    currency || "USD",
  );
  // The service fee: the order's own line, and each consignment's part of it.
  applyServiceFeeToSubOrders(
    subOrders as Array<{ subtotal?: number; couponDiscount?: number; feeShare?: number; feeTaxShare?: number }>,
    serviceFee,
    currency || "USD",
  );

  const preorderReleaseDate = getPreorderReleaseDateForOrder(items);
  const preorderItems = items.filter(
    (item) => item.purchaseType === PURCHASE_TYPE.PREORDER,
  );
  const preorderPaymentModes = new Set(
    preorderItems.map((item) => item.preorderPaymentMode || "full"),
  );
  const preorderPaymentMode =
    preorderPaymentModes.size === 1
      ? Array.from(preorderPaymentModes)[0]
      : hasPreorder
        ? "full"
        : undefined;
  const preorderDepositAmount = preorderItems.reduce(
    (sum, item) => sum + Number(item.preorderDepositAmount || 0),
    0,
  );
  // The same split the charge was worked out from, written onto every line,
  // consignment and the order, so the balance asked for later is the one the
  // shopper agreed to at checkout.
  const preorderOutstandingAmount = preorderItems.reduce(
    (sum, item) => sum + Number(outstandingOf(item) || 0),
    0,
  );

  // Everything the order IS, as a value — no number on it yet, nothing
  // written. That separation is the whole point: the same document is what a
  // checkout attempt stores as its snapshot while the shopper is away at the
  // gateway, and what `createOrderFromAttempt` turns into an order once the
  // money has actually arrived.
  //
  // A gateway order's coupon use is counted on the capture/verify path, so an
  // abandoned payment doesn't burn one — the checkout holds it meanwhile. Cash
  // on delivery and pay-later took theirs before calling here, the order
  // itself being the commitment.
  const ruleCollections = await ruleCollectionsRead;
  // The advance's slice of each consignment and what the doors collect,
  // worked out from the very figures the courier's amount is read from.
  const advance = params.codAdvance
    ? allocateOrderCodAdvance(
        {
          currency: currency || "USD",
          total,
          tax,
          shippingCost,
          discount,
          coupon: coupon ? { type: coupon.type, fundedBy: coupon.fundedBy } : undefined,
          customs: customs ? { dutyAmount: customs.dutyAmount } : undefined,
          tip: Math.max(0, Number(tip) || 0),
          fees: serviceFee ? [feeLineOf(serviceFee)] : undefined,
          storeCredit: params.storeCredit,
          subOrders: subOrders as Array<Record<string, unknown>>,
        } as Parameters<typeof allocateOrderCodAdvance>[0],
        { online: params.codAdvance.amount, rule: params.codAdvance.rule.kind },
      )
    : null;
  if (advance) {
    (subOrders as Array<{ advanceShare?: number }>).forEach((sub, index) => {
      sub.advanceShare = advance.shares[index] ?? 0;
    });
  }
  const orderDocument = {
    inventoryReservationSourceId: params.inventoryReservationSourceId,
    customerId,
    guestEmail,
    currency: currency || "USD",
    items: items.map((item: CheckoutCartItem) => ({
      productId: item.productId._id,
      variantId: item.variantId,
      vendorId: getOrderItemVendorId(item.productId.vendorId, vendorContext),
      name: item.productId.name,
      sku: item.productId.sku || "",
      quantity: item.quantity,
      price: item.price,
        // As the shopper was shown it at checkout; an order made from this
        // attempt later keeps it.
        finalSale: isFinalSaleProduct(
          item.productId,
          item.variantId,
          finalSaleCollectionIdsOf(orderSettings),
          ruleCollections.get(String(item.productId._id)),
        ),
        // Its own return window, from its product or a collection (R6).
        returnWindowDays: productReturnWindowDays(
          item.productId,
          returnWindowOverridesOf(orderSettings),
          ruleCollections.get(String(item.productId._id)),
        ),
        quoteId: item.quoteId,
        // The quantity rule this line was accepted under, so the order says
        // what it was held to after the catalogue changes. Absent when none
        // applied — no rule, or a quote that fixed the lot.
        orderQuantityPolicy: orderQuantityPolicySnapshot(
          item.productId,
          item.variantId
            ? (item.productId.variants?.find(
                (candidate) => candidate._id.toString() === String(item.variantId),
              ) as OrderQuantityPolicySource | undefined)
            : undefined,
          Boolean(item.quoteId),
        ),
        cost: resolveOrderItemCost({
          product: item.productId,
          variantId: item.variantId,
        }),
        image: item.productId.images?.[0],
        purchaseType: item.purchaseType || PURCHASE_TYPE.STANDARD,
        preorderReleaseDate: item.preorderReleaseDate,
        preorderMessage: item.preorderMessage,
        preorderStatus:
          item.purchaseType === PURCHASE_TYPE.PREORDER
            ? PREORDER_ITEM_STATUS.RESERVED
            : undefined,
        preorderPaymentMode: item.preorderPaymentMode,
        preorderDepositAmount: item.preorderDepositAmount,
        preorderOutstandingAmount: outstandingOf(item),
        preorderSupplierEta: item.preorderSupplierEta,
        preorderBatchName: item.preorderBatchName,
        couponDiscount: couponShareByLine.get(item),
        // The tax this line carried, as its consignment line records it — a
        // return of the line reads it from here.
        taxRate: taxGetters.getTaxRate?.(item),
        tax: taxGetters.getTax?.(item),
        taxParts: taxGetters.getTaxParts?.(item),
        customs: buildOrderItemCustomsSnapshot({
          productShipping: item.productId.shipping,
          variantShipping: item.variantId
            ? item.productId.variants?.find(
                (candidate) =>
                  candidate._id.toString() === String(item.variantId),
              )
            : undefined,
        }),
        ...variantSnapshotByLine.get(item),
      })),
    subOrders,
    shippingAddress,
    billingAddress,
    digitalOnly: Boolean(digitalOnly),
    paymentMethod,
    paymentStatus,
    stripeSessionId,
    stripePaymentIntentId,
    paypalOrderId,
    razorpayOrderId,
    checkoutCartId,
    checkoutFingerprint,
    gatewayCheckoutUrl,
    paystackReference,
    pesapalOrderTrackingId,
    pesapalMerchantReference,
    iotecTransactionId,
    iotecExternalId,
    orangeMoneyOrderId,
    mtnMomoReferenceId,
    mtnMomoPhone,
    sslcommerzTranId,
    sslcommerzSessionKey,
    paymateTranId,
    bkashPaymentId,
    bkashMerchantInvoiceNumber,
    subtotal,
    shippingCost,
    shippingMethod,
    fulfillment,
    customs: customs
      ? {
          dutyAmount: customs.dutyAmount,
          dutyMode: customs.dutyMode,
          international: customs.international,
          collectedAtCheckout: customs.collectedAtCheckout,
        }
      : undefined,
    tax,
    discount,
    coupon: coupon
      ? {
          code: coupon.code,
          type: coupon.type,
          value: coupon.value,
          couponId: coupon.couponId,
          reservationId: coupon.reservationId,
          fundedBy: coupon.fundedBy,
          usageIncremented: Boolean(couponUseTaken),
        }
      : undefined,
    total,
    ...(tipAmount > 0 ? { tip: tipAmount, tipHeld: true } : {}),
    ...(serviceFee ? { fees: [feeLineOf(serviceFee)] } : {}),
    hasPreorder,
    preorderStatus: hasPreorder ? PREORDER_ITEM_STATUS.RESERVED : undefined,
    preorderReleaseDate,
    preorderAcknowledgedAt: hasPreorder ? new Date() : undefined,
    ...(params.preorderMandateText
      ? {
          preorderMandateAcceptedAt: new Date(),
          preorderMandateText: params.preorderMandateText,
          ...(params.preorderSavedPaymentMethodId
            ? {
                preorderSavedPaymentMethodId:
                  params.preorderSavedPaymentMethodId,
                ...(params.stripeCustomerId
                  ? { stripeCustomerId: params.stripeCustomerId }
                  : {}),
              }
            : {}),
        }
      : {}),
    preorderPaymentMode,
    preorderDepositAmount,
    preorderOutstandingAmount,
    // Pickup orders used to be created CANCELLED and activated only once slot
    // capacity was confirmed. With no capacity to claim there is nothing to
    // wait for — and the old dance was fragile besides, since every non-Stripe
    // finalizer refuses to touch a CANCELLED order, so a failed activation
    // stranded a paid-for order permanently.
    status: initialOrderStatus,
    customerNote,
    contactPhone,
    checkoutFields: checkoutFields?.length ? checkoutFields : undefined,
    attribution: attribution ?? undefined,
    // The return rules of the moment the shopper paid, which an order made
    // from a checkout attempt days later must keep.
    returnTerms: returnTermsForNewOrder(orderSettings),
    ...(params.storeCredit ? { storeCredit: params.storeCredit } : {}),
    ...(params.codAdvance && advance
      ? { codAdvance: params.codAdvance, codBalanceAmount: advance.balance }
      : {}),
    ...(params.paidAt ? { paidAt: params.paidAt } : {}),
    ...(params.idempotencyKey ? { idempotencyKey: params.idempotencyKey } : {}),
  };

  return orderDocument;
}

/**
 * Build the document and place the order — what every path that commits at
 * checkout does. The write and the three things placing an order always does
 * live in `lib/orders/persist-order.ts`, which a checkout attempt's promotion
 * calls with the very same document days later.
 */
export async function createOrder(
  params: Parameters<typeof buildOrderDocument>[0],
) {
  const order = await persistOrderFromDocument(await buildOrderDocument(params), {
    orderPrefix: params.orderPrefix,
  });
  // The credit's hold now belongs to this order, which decides what becomes
  // of it (R8).
  if (params.storeCredit?.holdKey) {
    await linkStoreCreditHold({
      holdKey: params.storeCredit.holdKey,
      orderId: String(order._id),
    }).catch((err) => console.error("Failed to tie a store credit hold to its order:", err));
  }
  // A guest's first order under a referral attribution: tracked by email now,
  // bound to an account later by `claimGuestCustomerData` — see
  // `ensureGuestReferralFromAttribution`. Dynamically imported, same reason
  // P1-2's commission engine gave for its own two calls into this same
  // order-rewards surface: this function is reached (and narrowly mocked) by
  // a very wide pre-existing test suite, and a rejection from a dynamic
  // import is an ordinary catchable promise, where a static one would crash
  // the whole module graph before any of those tests' mocks get a say.
  // A guest order's `customerId` points at the guest's cart, not a User
  // (see the model's own comment on that field) — `guestEmail` is the real
  // "no account behind this" signal, set only when `prepareCheckout` found
  // neither a signed-in user nor an existing account to claim the order
  // under.
  if (
    order.guestEmail &&
    order.attribution?.program === "referral" &&
    !order.attribution.rejectedReason &&
    order.attribution.trackingCodeId &&
    order.attribution.ownerUserId
  ) {
    await import("@/lib/referral/referral")
      .then(({ ensureGuestReferralFromAttribution }) =>
        ensureGuestReferralFromAttribution({
          guestEmail: order.guestEmail!,
          trackingCodeId: order.attribution!.trackingCodeId!,
          ownerUserId: order.attribution!.ownerUserId!,
        }),
      )
      .catch((err) => console.error("Failed to create a guest referral stub:", err));
  }
  return order;
}
