import { currencyPriceScale, quantizeToCurrency } from "@/lib/intl/money";

/**
 * The rules of the rider tip (module spec §10), free of the database so the
 * checkout, the delivery and the refunds all read the same ones.
 *
 * A tip is offered at checkout when the store switched tips on (Settings →
 * Rider pay), the customer pays online and at least one parcel will go with a
 * store rider. The customer picks a preset, types an amount or skips it; the
 * store sets a maximum. It is split equally across the parcels a store rider
 * carries and goes in full to the rider who delivers each one.
 */

/** The ways of paying that take the customer's money online: not cash on delivery, not store credit alone. */
const ONLINE_PAYMENT_METHODS: ReadonlySet<string> = new Set([
  "card",
  "stripe",
  "paypal",
  "razorpay",
  "paystack",
  "pesapal",
  "iotec",
  "orange_money",
  "mtn_momo",
]);

/** Whether a payment method is one a tip can be paid with. None chosen yet counts: the shopper may still pick one. */
export function tipPaymentAllowed(paymentMethod?: string | null): boolean {
  if (!paymentMethod) return true;
  return ONLINE_PAYMENT_METHODS.has(String(paymentMethod).toLowerCase());
}

/** Settings → Rider pay → Online tips, as the checkout reads them. */
export interface TipSettings {
  enabled: boolean;
  /** The amounts offered as buttons, ascending. */
  presets: number[];
  /** The most one tip may be; 0 means no limit. */
  maximum: number;
}

type TipSettingsSource = {
  riderPay?: { tips?: { enabled?: boolean | null; presets?: number[] | null; maximum?: number | null } | null } | null;
} | null;

/** The store's tip settings in the store's currency: presets whole, positive, distinct and sorted. */
export function readTipSettings(settings: TipSettingsSource | undefined, currency: string): TipSettings {
  const tips = settings?.riderPay?.tips;
  const presets = [
    ...new Set(
      (tips?.presets ?? [])
        .map((value) => quantizeToCurrency(Number(value), currency))
        .filter((value) => Number.isFinite(value) && value > 0),
    ),
  ].sort((a, b) => a - b);
  const maximum = quantizeToCurrency(Math.max(0, Number(tips?.maximum) || 0), currency);
  return { enabled: Boolean(tips?.enabled), presets, maximum };
}

/** Why a tip is not offered on an order. */
export type TipUnavailable = "off" | "payment_method" | "no_rider";

export interface TipOffer {
  offered: boolean;
  /** Set when `offered` is false. */
  unavailable?: TipUnavailable;
  settings: TipSettings;
}

/**
 * Whether the tip is offered on this order. `hasRiderParcels` is the custody
 * rule asked before the order exists (`checkoutHasRiderParcels`).
 */
export function decideTipOffer(params: {
  settings: TipSettings;
  deliveryEnabled: boolean;
  hasRiderParcels: boolean;
  paymentMethod?: string | null;
}): TipOffer {
  const { settings } = params;
  if (!settings.enabled || !params.deliveryEnabled) return { offered: false, unavailable: "off", settings };
  if (!params.hasRiderParcels) return { offered: false, unavailable: "no_rider", settings };
  if (!tipPaymentAllowed(params.paymentMethod)) return { offered: false, unavailable: "payment_method", settings };
  return { offered: true, settings };
}

export interface PricedTip {
  /** What is added to the order: 0 when there is no tip or it is not taken. */
  amount: number;
  /** Why the request cannot be taken as it is, in words for the shopper. */
  error?: string;
}

const NOT_OFFERED_MESSAGE: Record<TipUnavailable, string> = {
  off: "Tips are not available for this order.",
  no_rider: "Tips are not available for this order.",
  payment_method: "Tips are only taken on payments made online.",
};

/**
 * What the shopper asked to tip, as it will be charged. A quote (`place`
 * false) leaves out what cannot be taken and says so; placing refuses it. A
 * tip asked for when none is offered is simply not taken by a quote, which is
 * what a shopper switching to cash on delivery should see.
 */
export function priceTip(params: {
  requested: unknown;
  offer: TipOffer;
  currency: string;
  place: boolean;
}): PricedTip {
  const { requested, offer, currency } = params;
  if (requested === undefined || requested === null || requested === 0) return { amount: 0 };
  const value = Number(requested);
  if (!Number.isFinite(value) || value < 0) return { amount: 0, error: "Enter a tip of zero or more." };

  const amount = quantizeToCurrency(value, currency);
  if (amount <= 0) return { amount: 0 };
  if (!offer.offered) {
    return params.place ? { amount: 0, error: NOT_OFFERED_MESSAGE[offer.unavailable ?? "off"] } : { amount: 0 };
  }
  const { maximum } = offer.settings;
  if (maximum > 0 && amount > maximum) {
    return { amount: 0, error: `The most you can tip is ${maximum}.` };
  }
  return { amount };
}

/**
 * A tip split equally across parcels, in whole minor units: the units that do
 * not divide go one each to the first parcels, so the parts always add up to
 * the tip.
 */
export function splitTip(amount: number, parcels: number, currency: string): number[] {
  if (parcels <= 0) return [];
  const scale = 10 ** currencyPriceScale(currency);
  const units = Math.round(quantizeToCurrency(amount, currency) * scale);
  const base = Math.floor(units / parcels);
  const extra = units - base * parcels;
  return Array.from({ length: parcels }, (_, index) => (base + (index < extra ? 1 : 0)) / scale);
}

/** The parts of an order this module reads to say where its tip stands. */
export interface TippedOrder {
  tip?: number | null;
  subOrders?: Array<{
    tip?: number | null;
    tipPaidAt?: Date | string | null;
    tipRefundedAt?: Date | string | null;
  } | null> | null;
}

/**
 * Where an order's tip stands, in money.
 *
 * `held` is still waiting for its delivery: it is the customer's until the
 * rider delivers, or the parcel is called off. `paid` is the rider's, booked in
 * their wallet at delivery. A tip already given back is neither. An order
 * whose tip was not recorded parcel by parcel holds all of it.
 */
export function tipFigures(order: TippedOrder): { held: number; paid: number } {
  const subOrders = (order.subOrders || []).filter((sub): sub is NonNullable<typeof sub> => Boolean(sub));
  const recorded = subOrders.reduce((sum, sub) => sum + Math.max(0, Number(sub.tip) || 0), 0);
  if (!(recorded > 0)) return { held: Math.max(0, Number(order.tip) || 0), paid: 0 };

  let held = 0;
  let paid = 0;
  for (const sub of subOrders) {
    const tip = Math.max(0, Number(sub.tip) || 0);
    if (!(tip > 0) || sub.tipRefundedAt) continue;
    if (sub.tipPaidAt) paid += tip;
    else held += tip;
  }
  return { held, paid };
}

/** What one parcel still holds of the tip: not paid to the rider, not given back. */
export function heldTipOf(
  sub:
    | {
        tip?: number | null;
        tipPaidAt?: Date | string | null;
        tipRefundedAt?: Date | string | null;
      }
    | null
    | undefined,
): number {
  if (!sub || sub.tipPaidAt || sub.tipRefundedAt) return 0;
  return Math.max(0, Number(sub.tip) || 0);
}

/**
 * The tip a rider is owed for delivering this parcel: what it holds, unless the
 * customer has it back or is being given it back, or refunds on the order have
 * already reached into the tips (a refund the gateway reported by itself).
 */
export function tipOwedAtDelivery(
  order: TippedOrder & { total?: number | null; refundedTotal?: number | null },
  sub:
    | {
        tip?: number | null;
        tipPaidAt?: Date | string | null;
        tipRefundedAt?: Date | string | null;
        tipRefundClaimedAt?: Date | string | null;
      }
    | null
    | undefined,
): number {
  const held = heldTipOf(sub);
  if (!(held > 0) || sub?.tipRefundClaimedAt) return 0;
  const allHeld = tipFigures(order).held;
  const refunded = Math.max(0, Number(order.refundedTotal) || 0);
  if (refunded > Math.max(0, Number(order.total) || 0) - allHeld + 0.01) return 0;
  return held;
}

/**
 * What one parcel's tip still counts for in the money an order collected: all
 * of it until it is paid to the rider. A tip given back is still money that
 * came in, and the refund that returned it is counted against it.
 */
export function unpaidTipOf(
  sub: { tip?: number | null; tipPaidAt?: Date | string | null } | null | undefined,
): number {
  if (!sub || sub.tipPaidAt) return 0;
  return Math.max(0, Number(sub.tip) || 0);
}
