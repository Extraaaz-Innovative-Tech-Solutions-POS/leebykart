import { currencyMinorUnitExponent, quantizeToCurrency } from "@/lib/intl/money";
import {
  COD_ADVANCE_DEFAULT_MAX_PERCENT,
  COD_ADVANCE_REFUSAL_POLICIES,
  COD_ADVANCE_RULES,
  quoteCodAdvance,
  type CodAdvanceMode,
  type CodAdvanceQuote,
  type CodAdvanceRefusalPolicy,
  type CodAdvanceRule,
  type CodAdvanceRuleConfig,
} from "@/lib/payments/cod-advance";

/**
 * The store's cash-on-delivery advance settings (`settings.payment.cod.advance`)
 * read into one shape, and the question every checkout asks of them: does this
 * cart pay part of its cash on delivery online, how much, and must it?
 *
 * Pure and free of `server-only`: the checkout page prices the advance the
 * same way the server does, and the server refuses an order whose shown
 * advance no longer matches (409 `cod_advance_changed`), as it does for the
 * service fee.
 */

/**
 * The gateways an advance may be paid through, in the order a checkout offers
 * them. Most hold a checkout open without writing an order
 * (lib/checkout/gateway-start/attempt.ts), so an advance nobody paid leaves
 * nothing behind; mobile money writes its order before the payment, as it
 * does for any order (`COD_ADVANCE_ORDER_FIRST_GATEWAYS`).
 */
export const COD_ADVANCE_GATEWAYS = [
  "bkash",
  "sslcommerz",
  "card",
  "paypal",
  "razorpay",
  "paystack",
  "pesapal",
  "paymate",
  "mtn_momo",
  "iotec",
  "orange_money",
] as const;
export type CodAdvanceGateway = (typeof COD_ADVANCE_GATEWAYS)[number];

/**
 * The advance gateways that write the order before the money: a prompt goes
 * to the payer's phone (or Orange's page opens) against an order that must
 * already exist. Such an order is a cash-on-delivery order awaiting its
 * advance — held from shipping, and locked while the payment is in flight —
 * until the gateway's callback, status poll or reconcile sweep settles it, or
 * the expiry sweep closes it on the gateway's own window.
 */
export const COD_ADVANCE_ORDER_FIRST_GATEWAYS = ["mtn_momo", "iotec", "orange_money"] as const;

export function isOrderFirstAdvanceGateway(gateway: unknown): boolean {
  return (COD_ADVANCE_ORDER_FIRST_GATEWAYS as readonly string[]).includes(String(gateway || ""));
}

export const COD_ADVANCE_ROUNDING_STEPS = [1, 10, 50, 100] as const;

const GATEWAY_NAMES: Record<string, string> = {
  bkash: "bKash",
  sslcommerz: "SSLCommerz",
  card: "Card",
  paypal: "PayPal",
  razorpay: "Razorpay",
  paystack: "Paystack",
  pesapal: "Pesapal",
  paymate: "PayMate",
  mtn_momo: "MTN MoMo",
  iotec: "ioTec Pay",
  orange_money: "Orange Money",
  manual: "recorded payment",
};

/** A gateway's name as staff and shoppers read it beside an advance. */
export function codAdvanceGatewayName(gateway: string | null | undefined): string {
  return GATEWAY_NAMES[String(gateway || "")] || String(gateway || "");
}

/** The 409 a checkout gets when the advance it showed is not the one the server prices. */
export const COD_ADVANCE_CHANGED_REASON = "cod_advance_changed";

/**
 * Whether an error is the checkout refusing an advance that is not the one it
 * would price now — the offer gone, its figure moved, or newly required. The
 * shopper app answers it as any moved figure: PRICES_CHANGED, with the quote
 * as it now stands.
 */
export function isCodAdvanceChanged(error: unknown): boolean {
  const refusal = error as { statusCode?: number; details?: { reason?: unknown } } | null;
  return refusal?.statusCode === 409 && refusal.details?.reason === COD_ADVANCE_CHANGED_REASON;
}

export interface CodAdvanceSettings {
  mode: "off" | CodAdvanceMode;
  rule: CodAdvanceRule;
  amount: number;
  percent: number;
  minimum: number;
  maximumPercent: number;
  rounding: number;
  requireAtOrAbove: number;
  /** Optional mode: required from a shopper with this many parcels back undelivered; 0 never. */
  requireAfterRefusals: number;
  /** Optional mode: required on a shopper's first order. */
  requireOnFirstOrder: boolean;
  /** Store credit given once an order whose advance was paid online is delivered; 0 none. */
  incentiveCredit: number;
  minOrderTotal: number;
  maxOrderTotal: number;
  allowCustomAmount: boolean;
  gateways: CodAdvanceGateway[];
  refusalPolicy: CodAdvanceRefusalPolicy;
  explanation: string;
}

/** The settings as the storefront receives them, with the gateways able to take an advance now. */
export interface PublicCodAdvanceSettings extends CodAdvanceSettings {
  availableGateways: CodAdvanceGateway[];
}

const nonNegative = (value: unknown): number => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
};

/**
 * The settings as a checkout reads them. Missing reads as off; a rule that
 * cannot ask for anything (a fixed advance of nothing, a percentage of
 * nothing) reads as off too, so a half-filled form never asks a shopper for a
 * wrong amount — the settings screen says why.
 */
export function resolveCodAdvanceSettings(raw: unknown): CodAdvanceSettings {
  const value = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const mode =
    value.mode === "optional" || value.mode === "required" ? (value.mode as CodAdvanceMode) : "off";
  const rule = (COD_ADVANCE_RULES as readonly string[]).includes(String(value.rule))
    ? (value.rule as CodAdvanceRule)
    : "delivery_charge";
  const gateways = Array.isArray(value.gateways)
    ? (value.gateways as unknown[])
        .map(String)
        .filter((gateway): gateway is CodAdvanceGateway =>
          (COD_ADVANCE_GATEWAYS as readonly string[]).includes(gateway),
        )
    : [...COD_ADVANCE_GATEWAYS];
  const settings: CodAdvanceSettings = {
    mode,
    rule,
    amount: nonNegative(value.amount),
    percent: Math.min(100, nonNegative(value.percent)),
    minimum: nonNegative(value.minimum),
    maximumPercent:
      Math.min(100, nonNegative(value.maximumPercent)) || COD_ADVANCE_DEFAULT_MAX_PERCENT,
    rounding: Math.max(1, nonNegative(value.rounding) || 1),
    requireAtOrAbove: nonNegative(value.requireAtOrAbove),
    requireAfterRefusals: Math.floor(nonNegative(value.requireAfterRefusals)),
    requireOnFirstOrder: value.requireOnFirstOrder === true,
    incentiveCredit: nonNegative(value.incentiveCredit),
    minOrderTotal: nonNegative(value.minOrderTotal),
    maxOrderTotal: nonNegative(value.maxOrderTotal),
    allowCustomAmount: value.allowCustomAmount === true,
    gateways,
    refusalPolicy: (COD_ADVANCE_REFUSAL_POLICIES as readonly string[]).includes(String(value.refusalPolicy))
      ? (value.refusalPolicy as CodAdvanceRefusalPolicy)
      : "refund_full",
    explanation: typeof value.explanation === "string" ? value.explanation.trim().slice(0, 500) : "",
  };
  return codAdvanceSettingsProblem(settings) ? { ...settings, mode: "off" } : settings;
}

/**
 * Why switched-on settings cannot ask for anything, for the settings screen;
 * null when they can. Never a reason to fail a checkout: the resolver reads
 * such settings as off.
 */
export function codAdvanceSettingsProblem(
  settings: Pick<CodAdvanceSettings, "mode" | "rule" | "amount" | "percent" | "minimum" | "gateways">,
): "amount_required" | "percent_required" | "no_gateway" | null {
  if (settings.mode === "off") return null;
  if (settings.gateways.length === 0) return "no_gateway";
  if (settings.rule === "fixed" && !(settings.amount > 0)) return "amount_required";
  if (settings.rule === "percent" && !(settings.percent > 0)) return "percent_required";
  return null;
}

/** The rule as the pure pricing reads it. */
export function codAdvanceRuleConfig(settings: CodAdvanceSettings): CodAdvanceRuleConfig {
  return {
    rule: settings.rule,
    amount: settings.amount,
    percent: settings.percent,
    minimum: settings.minimum,
    maximumPercent: settings.maximumPercent,
    rounding: settings.rounding,
  };
}

/**
 * The least each gateway takes: SSLCommerz refuses anything under 10 BDT,
 * Stripe anything under about 50 cents, Razorpay under one rupee; the rest
 * take one whole unit at least. Unknown currencies ask the gateway.
 */
export function codAdvanceGatewayMinimum(gateway: string, currency: string): number {
  if (gateway === "sslcommerz") return 10;
  if (gateway === "card") return currencyMinorUnitExponent(currency) === 0 ? 0 : 0.5;
  if (gateway === "paypal") return currencyMinorUnitExponent(currency) === 0 ? 1 : 0.01;
  if (["bkash", "razorpay", "paystack", "pesapal", "paymate", "mtn_momo", "iotec", "orange_money"].includes(gateway)) {
    return 1;
  }
  return 0;
}

export type CodAdvanceOffer =
  /** No advance on this cart: plain cash on delivery, or no cash on delivery at all. */
  | {
      offered: false;
      /** Cash on delivery is not available without the advance the store insists on. */
      codUnavailable: boolean;
      reason:
        | "off"
        | "outside_order_range"
        | "no_gateway"
        | "nothing_due"
        | "below_gateway_minimum"
        | "covers_total"
        | "credit_covers";
    }
  | {
      offered: true;
      /** The shopper cannot choose plain cash on delivery. */
      required: boolean;
      gateways: CodAdvanceGateway[];
      allowCustomAmount: boolean;
      refusalPolicy: CodAdvanceRefusalPolicy;
      quote: Extract<CodAdvanceQuote, { ok: true }>;
    };

/**
 * Whether this cart pays part of its cash on delivery online.
 *
 * Not offered — plain cash on delivery as before — when the store has it off,
 * the order is outside the totals it applies to, the shopper's store credit
 * already covers the advance, or a seller on the order collects their own
 * cash: the advance would sit with the store while that seller's courier took
 * the rest (the rule store credit follows, `checkout-credit.ts`). When the
 * store requires it and no gateway can take it, or the rule asks for the whole
 * order, cash on delivery is not available on this cart at all.
 */
export function codAdvanceOffer(params: {
  settings: CodAdvanceSettings;
  currency: string;
  /** Everything the order charges, delivery included. */
  total: number;
  /** The delivery charged, after any free-shipping coupon. */
  delivery: number;
  storeCredit?: number;
  /** The advance gateways the store can take payments through right now. */
  availableGateways: readonly string[];
  /** The gateway the shopper chose, when they have; its minimum is the one that counts. */
  chosenGateway?: string;
  customAmount?: number | null;
  /**
   * Required on this cart whatever the mode says: a product on it asks for
   * the advance, or the shopper's history does (`requireAfterRefusals`,
   * `requireOnFirstOrder`) — decided on the server, which knows them.
   */
  requiredFor?: boolean;
}): CodAdvanceOffer {
  const { settings, currency } = params;
  if (settings.mode === "off") return { offered: false, codUnavailable: false, reason: "off" };
  const total = quantizeToCurrency(nonNegative(params.total), currency);
  const inRange =
    (!(settings.minOrderTotal > 0) || total >= settings.minOrderTotal) &&
    (!(settings.maxOrderTotal > 0) || total <= settings.maxOrderTotal);
  if (!inRange) return { offered: false, codUnavailable: false, reason: "outside_order_range" };
  // A seller who collects the cash at their own door takes the rest: the
  // store holds their parcel's advance for them and sets it against the
  // commission they owe (`advanceHeld`, lib/vendors/vendor-earnings.ts).
  const required =
    settings.mode === "required" ||
    params.requiredFor === true ||
    (settings.requireAtOrAbove > 0 && total >= settings.requireAtOrAbove);

  const gateways = settings.gateways.filter((gateway) =>
    params.availableGateways.includes(gateway),
  );
  if (gateways.length === 0) {
    return { offered: false, codUnavailable: required, reason: "no_gateway" };
  }
  const minimumOf = (gateway: string) => codAdvanceGatewayMinimum(gateway, currency);
  const gatewayMinimum =
    params.chosenGateway && gateways.includes(params.chosenGateway as CodAdvanceGateway)
      ? minimumOf(params.chosenGateway)
      : Math.min(...gateways.map(minimumOf));

  const quote = quoteCodAdvance({
    config: codAdvanceRuleConfig(settings),
    currency,
    total,
    delivery: params.delivery,
    storeCredit: params.storeCredit,
    gatewayMinimum,
    customAmount: settings.allowCustomAmount ? params.customAmount : undefined,
  });
  if (!quote.ok) {
    if (quote.reason === "custom_below_minimum" || quote.reason === "custom_above_total") {
      // A shopper's own figure out of range is answered by the price checks,
      // not by taking the offer away: quote the store's own figure instead.
      return codAdvanceOffer({ ...params, customAmount: undefined });
    }
    const codUnavailable = required && quote.reason === "covers_total";
    return {
      offered: false,
      codUnavailable,
      reason: quote.reason === "covers_total" ? "covers_total" : quote.reason,
    };
  }
  if (!(quote.online > 0)) {
    return { offered: false, codUnavailable: false, reason: "credit_covers" };
  }
  return {
    offered: true,
    required,
    gateways,
    allowCustomAmount: settings.allowCustomAmount,
    refusalPolicy: settings.refusalPolicy,
    quote,
  };
}

/** The public settings off the wire (`/api/settings/public`, or a 409's details); off when absent. */
export function readPublicCodAdvance(raw: unknown): PublicCodAdvanceSettings {
  const value = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    ...resolveCodAdvanceSettings(value),
    availableGateways: Array.isArray(value.availableGateways)
      ? (value.availableGateways as unknown[])
          .map(String)
          .filter((gateway): gateway is CodAdvanceGateway =>
            (COD_ADVANCE_GATEWAYS as readonly string[]).includes(gateway),
          )
      : [],
  };
}

/**
 * What a `cod_advance_changed` refusal says: the settings the server priced
 * with, whether the advance is gone from this cart altogether, and why. Null
 * for any other response.
 */
export function codAdvanceChangedDetails(body: unknown): {
  settings: PublicCodAdvanceSettings;
  withdrawn: boolean;
  offerReason: string;
  /** This cart must pay the advance — its products or the shopper's history ask for it. */
  required: boolean;
} | null {
  const details = (body as { details?: Record<string, unknown> } | null)?.details;
  if (!details || details.reason !== COD_ADVANCE_CHANGED_REASON) return null;
  return {
    settings: readPublicCodAdvance(details.settings),
    withdrawn: details.codAdvance == null,
    offerReason: typeof details.offerReason === "string" ? details.offerReason : "",
    required: details.required === true,
  };
}
