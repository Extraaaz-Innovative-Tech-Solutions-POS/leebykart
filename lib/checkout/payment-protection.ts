import {
  CHECKOUT_GATEWAY_IDS,
  CHECKOUT_GATEWAY_LABELS,
  type CheckoutGatewayId,
} from "@/lib/payments/checkout-gateway-ids";
import { isRecord } from "@/lib/utils";

/**
 * Payment protection: what the store can truthfully tell a shopper about
 * the safety of their money, beside the buy button, in the cart and at
 * checkout (Online Store → Checkout → Trust & reassurance).
 *
 * Every point is built from a setting the store's code enforces, never from
 * copy a merchant types, so it cannot claim what the store does not do:
 *   - secure payment: an online gateway is switched on and can take the
 *     payment; the shopper's card number or wallet PIN goes to it, not here.
 *   - cash on delivery: switched on.
 *   - refund if something's wrong: the return window the return flow
 *     enforces (lib/returns/return-policy.ts). Left out for an item that
 *     cannot be returned (final sale, a download); a pre-order states its
 *     cancel rule instead (lib/orders/preorder-cancel-refund.ts).
 *   - seller paid later: on a marketplace a seller's share of an ONLINE
 *     payment waits out the return window before a payout may take it
 *     (orderPayoutHoldCutoff, lib/vendors/vendor-earnings.ts). Cash a seller's
 *     own courier collected is the seller's from the door, so the point says
 *     "when you pay online".
 * There is no "refund if it never arrives" point: no claim flow backs it.
 *
 * The merchant may rename the headline and add one point of their own.
 *
 * Pure and client-safe. The server composes the facts
 * (payment-protection-server.ts); the web and the shopper app word them with
 * `protectionPoints`, each through its own translator.
 */

export interface PaymentProtectionSettings {
  enabled: boolean;
  /** Where it shows. The shopper app follows the same three. */
  product: boolean;
  cart: boolean;
  checkout: boolean;
  /** "" = the built-in translated headline. */
  headline: string;
  /** One point of the merchant's own; "" = none. */
  extraPoint: string;
  /** Logos of the payment methods that can take a payment now. */
  showLogos: boolean;
}

export const PROTECTION_TEXT_MAX = 120;

export function getDefaultPaymentProtectionSettings(): PaymentProtectionSettings {
  return {
    enabled: true,
    product: true,
    cart: true,
    checkout: true,
    headline: "",
    extraPoint: "",
    showLogos: true,
  };
}

const bool = (value: unknown, fallback: boolean) =>
  typeof value === "boolean" ? value : fallback;

const text = (value: unknown) =>
  typeof value === "string"
    ? value.replace(/\s+/g, " ").trim().slice(0, PROTECTION_TEXT_MAX)
    : "";

export function normalizePaymentProtectionSettings(
  value: unknown,
): PaymentProtectionSettings {
  const defaults = getDefaultPaymentProtectionSettings();
  const source = isRecord(value) ? value : {};
  return {
    enabled: bool(source.enabled, defaults.enabled),
    product: bool(source.product, defaults.product),
    cart: bool(source.cart, defaults.cart),
    checkout: bool(source.checkout, defaults.checkout),
    headline: text(source.headline),
    extraPoint: text(source.extraPoint),
    showLogos: bool(source.showLogos, defaults.showLogos),
  };
}

/** A payment method a logo can stand for. */
export type PaymentMarkId = CheckoutGatewayId | "cod";

export interface PaymentProtectionFacts {
  /** The merchant's switch and places; `false` everywhere when switched off. */
  places: { product: boolean; cart: boolean; checkout: boolean };
  headline: string;
  extraPoint: string;
  showLogos: boolean;
  /** Online gateways switched on AND able to take a payment, in checkout order. */
  gateways: CheckoutGatewayId[];
  cod: boolean;
  /** The store's return window in days; `null` for no time limit. */
  returnWindowDays: number | null;
  /**
   * A marketplace that takes online payments: a seller's share waits out the
   * return window. `capDays` is the wait for a window with no time limit.
   */
  sellerHold: { capDays: number } | null;
  /** The refund policy page is published. */
  policyPage: boolean;
}

export function paymentProtectionFactsFrom(input: {
  settings: PaymentProtectionSettings;
  readyGateways: readonly CheckoutGatewayId[];
  cod: boolean;
  returnPolicy: { windowDays: number | null; payoutHoldMaxDays: number };
  multiVendor: boolean;
  policyPage: boolean;
}): PaymentProtectionFacts {
  const { settings } = input;
  const ready = new Set(input.readyGateways);
  const gateways = CHECKOUT_GATEWAY_IDS.filter((id) => ready.has(id));
  return {
    places: {
      product: settings.enabled && settings.product,
      cart: settings.enabled && settings.cart,
      checkout: settings.enabled && settings.checkout,
    },
    headline: settings.headline,
    extraPoint: settings.extraPoint,
    showLogos: settings.showLogos,
    gateways,
    cod: input.cod,
    returnWindowDays: input.returnPolicy.windowDays,
    sellerHold:
      input.multiVendor && gateways.length > 0
        ? { capDays: input.returnPolicy.payoutHoldMaxDays }
        : null,
    policyPage: input.policyPage,
  };
}

/**
 * Cash on delivery and nothing else: "All transactions are secure and
 * encrypted" says nothing true there, as no transaction happens online.
 */
export function isCashOnlyCheckout(facts: PaymentProtectionFacts | null | undefined) {
  return Boolean(facts && facts.cod && facts.gateways.length === 0);
}

/** The logos to show, in checkout order, cash last. Empty when switched off. */
export function paymentMarksOf(facts: PaymentProtectionFacts): PaymentMarkId[] {
  if (!facts.showLogos) return [];
  return [...facts.gateways, ...(facts.cod ? (["cod"] as const) : [])];
}

export const PAYMENT_MARK_LABELS: Record<PaymentMarkId, string> = {
  ...CHECKOUT_GATEWAY_LABELS,
  cod: "Cash on delivery",
};

/**
 * What the points are said about.
 *   - product: one product, with the return terms its page shows
 *     (`returns` null = it cannot be returned), the chosen variant's final
 *     sale answer, and whether it is being bought as a pre-order.
 *   - store: a cart or checkout, with the store's window. `allFinalSale`
 *     when no line in it can be returned.
 */
export type ProtectionScope =
  | {
      kind: "product";
      returns: { windowDays: number | null } | null;
      finalSale: boolean;
      preorder: boolean;
    }
  | { kind: "store"; allFinalSale?: boolean };

export type ProtectionPointKind =
  | "secure_payment"
  | "cash_on_delivery"
  | "refund"
  | "preorder_cancel"
  | "seller_hold"
  | "custom";

export interface ProtectionPoint {
  kind: ProtectionPointKind;
  title: string;
  /** Absent on the merchant's own point, which is one sentence. */
  text?: string;
}

export type ProtectionSay = (
  key: string,
  fallback: string,
  values?: Record<string, string | number>,
) => string;

/** An English fallback with its `{placeholders}` filled, as next-intl fills a message. */
export function fillProtectionFallback(
  fallback: string,
  values?: Record<string, string | number>,
): string {
  if (!values) return fallback;
  return fallback.replace(/\{(\w+)\}/g, (token, name: string) =>
    name in values ? String(values[name]) : token,
  );
}

/** The English sentences, for a reader with no message catalogue. */
export const englishProtectionSay: ProtectionSay = (_key, fallback, values) =>
  fillProtectionFallback(fallback, values);

function listOf(names: string[], locale: string): string {
  try {
    return new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(names);
  } catch {
    return names.join(", ");
  }
}

/** The headline, the merchant's or the built-in one. */
export function protectionHeadline(facts: PaymentProtectionFacts, say: ProtectionSay) {
  return facts.headline || say("protection.headline", "Secure payment and buyer protection");
}

/** The window the refund point speaks of here, or `undefined` for no refund point. */
function refundWindow(
  facts: PaymentProtectionFacts,
  scope: ProtectionScope,
): number | null | undefined {
  if (scope.kind === "product") {
    if (scope.preorder || scope.finalSale || !scope.returns) return undefined;
    return scope.returns.windowDays;
  }
  if (scope.allFinalSale) return undefined;
  return facts.returnWindowDays;
}

/**
 * The points, in the order the shopper meets the questions: is paying safe,
 * can I avoid paying online, what if it is wrong, who holds the money.
 */
export function protectionPoints(
  facts: PaymentProtectionFacts,
  scope: ProtectionScope,
  say: ProtectionSay,
  locale: string,
): ProtectionPoint[] {
  const points: ProtectionPoint[] = [];

  if (facts.gateways.length > 0) {
    points.push({
      kind: "secure_payment",
      title: say("protection.secure.title", "Secure payment"),
      text: say(
        "protection.secure.text",
        "Online payments go through {gateways}. This store never sees your card number or wallet PIN.",
        { gateways: listOf(facts.gateways.map((id) => CHECKOUT_GATEWAY_LABELS[id]), locale) },
      ),
    });
  }

  if (facts.cod) {
    points.push({
      kind: "cash_on_delivery",
      title: say("protection.cod.title", "Cash on delivery"),
      text: say(
        "protection.cod.text",
        "Prefer not to pay online? Pay in cash when your order arrives.",
      ),
    });
  }

  if (scope.kind === "product" && scope.preorder) {
    points.push({
      kind: "preorder_cancel",
      title: say("protection.preorder.title", "Cancel for a refund"),
      text: say(
        "protection.preorder.text",
        "Cancel until it is released for fulfilment and anything you have paid is refunded in full.",
      ),
    });
  }

  const window = refundWindow(facts, scope);
  if (window !== undefined) {
    points.push({
      kind: "refund",
      title: say("protection.refund.title", "Refund if something's wrong"),
      text:
        window === null
          ? say(
              "protection.refund.anyTime",
              "Damaged, wrong item or not as described? Return it for a refund.",
            )
          : say(
              "protection.refund.window",
              "Damaged, wrong item or not as described? Return it within {days} days for a refund.",
              { days: window },
            ),
    });
  }

  if (facts.sellerHold) {
    // The hold is the window the order was sold with; a window with no time
    // limit holds for the store's cap instead.
    const days = window ?? facts.returnWindowDays;
    points.push({
      kind: "seller_hold",
      title: say("protection.sellerHold.title", "Seller paid later"),
      text:
        days === null
          ? say(
              "protection.sellerHold.cap",
              "When you pay online, the seller is paid only {days} days after delivery.",
              { days: facts.sellerHold.capDays },
            )
          : say(
              "protection.sellerHold.window",
              "When you pay online, the seller is paid only after your {days}-day return window closes.",
              { days },
            ),
    });
  }

  if (facts.extraPoint) {
    points.push({ kind: "custom", title: facts.extraPoint });
  }

  return points;
}

/** The refund point's sentence alone, for the one line under the pay button. */
export function protectionSummary(points: ProtectionPoint[]): string | null {
  return points.find((point) => point.kind === "refund")?.text ?? null;
}
