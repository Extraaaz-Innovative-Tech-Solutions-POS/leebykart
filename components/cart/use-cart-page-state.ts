"use client";

/**
 * The cart page's brain, extracted from `CartPageContent` so the Electronics
 * theme's `cart-main` override can wear a different skin over the exact same
 * behavior. Everything stateful lives here — cart store, per-seller grouping,
 * order config, coupon, deferred tax, shipping estimate, analytics — and the
 * two skins render from the one return value. Markup-only helpers stay with
 * their skins; parsing/formatting helpers both need are exported below.
 */

import { posthogClient } from "@/lib/analytics/posthog-client";
import { useCart } from "@/hooks/use-cart";
import { groupCartItemsBySeller } from "@/lib/cart/cart-sellers";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { useRouter } from "@/hooks/use-locale-navigation";
import { toast } from "@/components/ui/toast-notification";
import { refusalMessage } from "@/lib/api/client";
import { useCurrency } from "@/providers/currency-provider";
import { cartTaxLines } from "@/lib/tax/tax-engine";
import {
  calculateCheckoutTotals,
  isFreeShippingCouponType,
} from "@/lib/catalog/discounts";
import {
  analyticsItemsFromCart,
  trackCartView,
} from "@/lib/analytics/events";
import { formatPreorderReleaseDate } from "@/lib/products/preorder-date";
import { priceServiceFee, serviceFeeWaiverGap } from "@/lib/checkout/service-fee";
import {
  cartChangeErrorText,
  cartLineFixText,
  cartLineIssueText,
  cartLineQuantityOptions,
  cartQuantityBlockedText,
} from "@/lib/cart/order-quantity-copy";
import type { CartItem } from "@/types";

export type CartLineMetadata = {
  availableStock?: number | null;
  categoryId?: string | null;
  comparePrice?: number | null;
  stock?: number | null;
};

type AppliedCoupon = {
  code: string;
  discount: number;
  type: string;
  discountTarget?: "subtotal" | "shipping";
  maxDiscount?: number;
};

type DeliveryDays = { min: number; max: number };

const CART_SUMMARY_SHIPPING_COST = 0;

function stripZeroDecimals(price: string) {
  return price.replace(/([.,]00)(?!\d)/, "");
}

export function formatPreorderDate(value?: unknown) {
  return formatPreorderReleaseDate(value);
}

export function getPreorderPaymentLabel(item: {
  preorderDepositAmount?: number;
  preorderOutstandingAmount?: number;
}) {
  const dueNow = Number(item.preorderDepositAmount || 0);
  const dueLater = Number(item.preorderOutstandingAmount || 0);
  if (dueLater <= 0) return "";
  return { dueNow, dueLater };
}

/**
 * The quantities a line's picker offers: its product's valid quantities —
 * from the minimum, a pack at a time, never past the most
 * (lib/cart/order-quantity-copy.ts) — or 1 to 10 for a product without a rule.
 */
export function getQuantityOptions(
  quantity: number,
  rule?: { min: number; increment: number; max: number | null },
  /** The most the line may hold now (`CartItem.maxQuantity`): the shelf too. */
  maxQuantity?: number,
) {
  return cartLineQuantityOptions(quantity, rule, maxQuantity);
}

export function useCartPageState() {
  const t = useTranslations();
  const router = useRouter();
  const params = useParams();
  const locale = params.locale as string;

  const {
    items,
    isLoading,
    subtotal,
    sellerCount,
    anySellerOffersPickup,
    hasShippableItems,
    orderConfig,
    updateItem,
    removeItem,
  } = useCart();
  const { currency, formatPrice } = useCurrency();

  const [updatingItems, setUpdatingItems] = useState<Set<string>>(new Set());

  // Named only when it matters. On a single-seller cart a "Sold by" header on
  // every line is noise; on a mixed one it is the reason the order behaves the
  // way it does further down the funnel.
  //
  // Two different numbers live here on purpose, and it matters which is used
  // where. `sellerCount` counts PHYSICAL lines only, because that is the rule
  // `resolvePickupEligibility` uses to refuse collection — so it, and only it,
  // decides whether the explanation appears. `sellerGroups.length` counts every
  // seller with a line in the bag, including one selling only a download, so it
  // is what the shopper can actually count on screen — and therefore the number
  // the sentence has to say. Using `sellerCount` in the copy printed "items
  // from 2 sellers" directly above three group headers.
  const unknownSellerLabel = t.has("cart.unknownSeller")
    ? t("cart.unknownSeller")
    : "Another seller";
  const sellerGroups = useMemo(
    () => groupCartItemsBySeller(items, unknownSellerLabel),
    [items, unknownSellerLabel],
  );
  const soldByLabel = (name: string) =>
    t.has("cart.soldBy") ? t("cart.soldBy", { seller: name }) : `Sold by ${name}`;

  const [isCouponOpen, setIsCouponOpen] = useState(false);
  const [appliedCoupon, setAppliedCoupon] = useState<AppliedCoupon | null>(
    null,
  );
  const [taxRequested, setTaxRequested] = useState(false);
  // Shipping estimate from the summary's estimator, once the shopper asks for
  // one. Null until then — the total keeps the "calculated at checkout"
  // convention rather than assuming zero is a price.
  const [estimatedShipping, setEstimatedShipping] = useState<number | null>(
    null,
  );
  // The delivery window that came with the shipping estimate, when the quoted
  // option carries one. Same convention as the cost: null means "no
  // trustworthy number", and the delivery strip stays hidden rather than
  // promising dates nobody quoted.
  const [estimatedDeliveryDays, setEstimatedDeliveryDays] =
    useState<DeliveryDays | null>(null);
  const cartViewSignature = useMemo(
    () =>
      items
        .map(
          (item) =>
            `${String(item.productId)}:${String(item.variantId || "")}:${
              item.quantity
            }`,
        )
        .join("|"),
    [items],
  );

  const formatCartPrice = (amount: number) =>
    stripZeroDecimals(formatPrice(amount));

  const handleUpdateQuantity = async (
    productId: string,
    quantity: number,
    variantId?: string,
  ) => {
    const key = variantId ? `${productId}-${variantId}` : productId;
    setUpdatingItems((prev) => new Set(prev).add(key));

    try {
      await updateItem(productId, quantity, variantId);
    } catch (error) {
      toast.error(refusalMessage(error) ?? cartChangeErrorText(t, error, t("common.error")));
    } finally {
      setUpdatingItems((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  const handleRemoveItem = async (productId: string, variantId?: string) => {
    try {
      const removedItem = items.find(
        (item) =>
          String(item.productId) === productId &&
          item.variantId?.toString() === variantId,
      );
      await removeItem(productId, variantId);
      posthogClient.capture("cart_item_removed", {
        product_id: productId,
        product_name: removedItem?.name,
        variant_id: variantId,
        price: removedItem?.price,
        quantity: removedItem?.quantity,
      });
      toast.success(t("cart.itemRemoved"));
    } catch (error) {
      toast.error(refusalMessage(error) ?? t("common.error"));
    }
  };

  // A line that breaks its product's quantity rule keeps checkout shut until
  // the shopper changes it — every cart design reads this one answer.
  const quantityBlocked = items.some((item) => item.quantityIssue);

  const handleCheckout = () => {
    if (quantityBlocked) return;
    posthogClient.capture("checkout_started", {
      item_count: items.length,
      subtotal,
      coupon_code: appliedCoupon?.code,
      currency: currency.code,
    });
    const couponQuery = appliedCoupon?.code
      ? `?coupon=${encodeURIComponent(appliedCoupon.code)}`
      : "";
    router.push(`/checkout${couponQuery}`);
  };

  const saleSavings = items.reduce((sum, item) => {
    const comparePrice = (item as CartLineMetadata).comparePrice;

    if (!comparePrice || comparePrice <= item.price) {
      return sum;
    }

    return sum + (comparePrice - item.price) * item.quantity;
  }, 0);
  const couponCartItems = useMemo(
    () =>
      items.map((item) => {
        const metadata = item as CartLineMetadata;

        return {
          productId: String(item.productId),
          price: item.price,
          quantity: item.quantity,
          categoryId: metadata.categoryId
            ? String(metadata.categoryId)
            : undefined,
          quoted: Boolean(item.quoteId),
        };
      }),
    [items],
  );
  // Both numbers have to agree before the notice appears, and they come from
  // different places: `sellerCount` is the server's last answer, `sellerGroups`
  // is derived from the lines on screen right now. `updateItem` drops a line
  // optimistically and only then refreshes, so dropping a seller's last unit
  // leaves a window where the server still says 2 while one group remains —
  // which rendered "items from 1 sellers". Requiring both keeps the notice off
  // until the two views of the bag agree.
  //
  // `anySellerOffersPickup` is the last gate, and the one that keeps the
  // sentence honest: `resolvePickupEligibility` short-circuits on
  // `multi_vendor` before it looks at a single branch, so "more than one
  // seller" says nothing about whether either of them runs a counter. Without
  // this the cart would blame the mix for collection that was never on offer.
  const showMixedCartNotice =
    sellerCount > 1 && sellerGroups.length > 1 && anySellerOffersPickup;

  const taxRate = Math.max(0, Number(orderConfig.taxRate || 0));
  // A product or category with its own rate makes tax apply even when the
  // store's own rate is 0.
  const isTaxConfigured = taxRate > 0 || items.some((item) => typeof item.taxRate === "number" && item.taxRate > 0);
  // Once the shopper has estimated shipping, the total includes it — a row
  // showing 70 above a total that ignores it would contradict itself.
  const summaryShippingCost = estimatedShipping ?? CART_SUMMARY_SHIPPING_COST;
  // Lines with a rate of their own are taxed at it, as checkout will tax them.
  const taxLines = taxRequested ? cartTaxLines(items, taxRate) : null;
  const totals = calculateCheckoutTotals({
    subtotal,
    shippingCost: summaryShippingCost,
    taxRate: taxRequested && isTaxConfigured ? taxRate : 0,
    coupon: appliedCoupon,
    currency: currency.code,
    taxLines,
  });
  const discount = totals.subtotalDiscount;
  const shippingDiscount = totals.shippingDiscount;
  // The store's service fee, shown here so checkout adds nothing the shopper
  // has not already seen (lib/checkout/service-fee.ts). A bag of pre-orders
  // that takes no money now is charged none, as checkout decides; its tax
  // joins the estimated tax only once the shopper asks for tax.
  const payLaterPreorder =
    items.length > 0 &&
    summaryShippingCost <= 0 &&
    items.every(
      (item) =>
        item.purchaseType === "preorder" &&
        Number(item.preorderOutstandingAmount || 0) >= item.price * item.quantity - 0.005,
    );
  const serviceFee = priceServiceFee({
    settings: orderConfig.serviceFee,
    goods: Math.max(0, subtotal - discount),
    payLaterPreorder,
    couponApplied: Boolean(appliedCoupon),
    // No `pickup`: it is chosen at checkout, after the bag.
    taxRate: taxRequested && isTaxConfigured ? orderConfig.serviceFee?.taxRate ?? 0 : 0,
    currency: currency.code,
  });
  const serviceFeeAmount = serviceFee?.amount ?? 0;
  // A store that waives the fee above an amount says how far off it is.
  const serviceFeeGap = serviceFeeAmount > 0
    ? serviceFeeWaiverGap(orderConfig.serviceFee, Math.max(0, subtotal - discount), currency.code)
    : null;
  const tax = totals.tax + (serviceFee?.tax ?? 0);
  const total = totals.total + serviceFeeAmount + (serviceFee?.tax ?? 0);
  const calculateTaxLabel = t.has("checkout.calculate")
    ? t("checkout.calculate")
    : "Calculate";
  const taxNotApplicableLabel = t.has("cart.taxNotApplicable")
    ? t("cart.taxNotApplicable")
    : "Tax is not applicable";
  const appliedCouponForDisplay = appliedCoupon
    ? {
        ...appliedCoupon,
        discount: isFreeShippingCouponType(appliedCoupon.type)
          ? shippingDiscount
          : discount,
      }
    : null;

  useEffect(() => {
    if (!items.length || !cartViewSignature) return;

    trackCartView({
      currency: currency.code,
      value: subtotal,
      items: analyticsItemsFromCart(items),
    });
  }, [cartViewSignature, currency.code, items, subtotal]);

  // Units, not lines — the header's cart badge counts units, and two numbers
  // that both claim to be "how much is in my cart" must agree.
  const unitCount = items.reduce((sum, item) => sum + item.quantity, 0);

  // The delivery strip promises dates, so it needs two consents: the
  // merchant's (`showEstimatedDelivery`) and a real quote carrying a window
  // (`estimatedDeliveryDays`, set by the estimator). No quote, no strip —
  // never a guess dressed up as a promise. Worded here so every cart design
  // promises exactly the same thing.
  let deliveryEstimateText = "";
  if (orderConfig.showEstimatedDelivery && estimatedDeliveryDays) {
    const dateFormat = new Intl.DateTimeFormat(locale || undefined, {
      month: "short",
      day: "numeric",
    });
    const from = new Date();
    from.setDate(from.getDate() + estimatedDeliveryDays.min);
    const to = new Date();
    to.setDate(to.getDate() + estimatedDeliveryDays.max);
    const dateRange = `${dateFormat.format(from)} – ${dateFormat.format(to)}`;
    deliveryEstimateText = t.has("cart.deliveryEstimate")
      ? t("cart.deliveryEstimate", { dateRange })
      : `Delivered by ${dateRange} via Standard Shipping`;
  }

  return {
    t,
    locale,
    items,
    unitCount,
    deliveryEstimateText,
    isLoading,
    subtotal,
    hasShippableItems,
    sellerGroups,
    soldByLabel,
    showMixedCartNotice,
    orderConfig,
    updatingItems,
    handleUpdateQuantity,
    handleRemoveItem,
    handleCheckout,
    quantityBlocked,
    // No line can be returned — each final sale, or nothing to ship back —
    // so the payment protection names no refund.
    allFinalSale:
      items.length > 0 &&
      (!hasShippableItems || items.every((item) => item.finalSale)),
    quantityBlockedText: cartQuantityBlockedText(t),
    lineIssueText: (item: CartItem) => cartLineIssueText(t, item),
    lineFixText: (quantity: number) => cartLineFixText(t, quantity),
    isCouponOpen,
    setIsCouponOpen,
    appliedCoupon,
    setAppliedCoupon,
    appliedCouponForDisplay,
    taxRequested,
    setTaxRequested,
    isTaxConfigured,
    taxNotApplicableLabel,
    calculateTaxLabel,
    setEstimatedShipping,
    setEstimatedDeliveryDays,
    summaryShippingCost,
    cartViewSignature,
    couponCartItems,
    currency,
    formatCartPrice,
    saleSavings,
    discount,
    tax,
    total,
    serviceFee:
      serviceFee && serviceFeeAmount > 0
        ? {
            label: serviceFee.label,
            amount: serviceFeeAmount,
            explanation: orderConfig.serviceFee?.explanation ?? "",
            /** A share of the goods rather than one fixed amount: the built-in (i) line differs. */
            percentBased: (orderConfig.serviceFee?.mode ?? "fixed") !== "fixed",
            waiverGap: serviceFeeGap,
          }
        : null,
  };
}
