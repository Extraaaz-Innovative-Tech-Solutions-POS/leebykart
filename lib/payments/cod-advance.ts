import { PAYMENT_STATUS } from "@/config/app.config";
import { currencyPriceScale, quantizeToCurrency } from "@/lib/intl/money";

/**
 * Cash on delivery with an advance ("partial COD"): the shopper pays part of
 * the order online at checkout and the courier collects the rest at the door.
 *
 * The order stays a cash-on-delivery order (`paymentMethod: "cod"`) — every
 * path that decides what the courier collects, when the order counts as paid
 * and who holds the cash already keys on that — and the advance is one more
 * payment on it, recorded in `Order.codAdvance` with its gateway's references
 * on the order's usual fields. `codBalanceAmount` is what the door still
 * collects, and each consignment carries its own slice of the advance
 * (`advanceShare`) so its courier collects its own balance and no more.
 *
 * Pure and free of `server-only`, so the checkout page, the gateway amount
 * checks, the carrier request and the ledger all read the same rules.
 */

export const COD_ADVANCE_RULES = ["fixed", "percent", "delivery_charge"] as const;
export type CodAdvanceRule = (typeof COD_ADVANCE_RULES)[number];

/** How the store offered the advance on an order: the shopper's choice, or the only way to COD. */
export const COD_ADVANCE_MODES = ["optional", "required"] as const;
export type CodAdvanceMode = (typeof COD_ADVANCE_MODES)[number];

/**
 * What happens to the advance when the parcel is refused at the door or cannot
 * be delivered. Never "keep it": no rule the store sells under lets a seller
 * keep a payment for goods the shopper never received, and the shopper is
 * told this one at checkout.
 */
export const COD_ADVANCE_REFUSAL_POLICIES = ["refund_full", "deduct_delivery", "manual"] as const;
export type CodAdvanceRefusalPolicy = (typeof COD_ADVANCE_REFUSAL_POLICIES)[number];

/** The most of an order the rule may ask for in advance unless the store says otherwise. */
export const COD_ADVANCE_DEFAULT_MAX_PERCENT = 50;

export interface CodAdvanceRuleConfig {
  rule: CodAdvanceRule;
  /** The fixed advance, in the order's currency. */
  amount?: number | null;
  /** The advance as a percent of the order total. */
  percent?: number | null;
  /** The least any rule asks for — a free delivery would otherwise ask for nothing. */
  minimum?: number | null;
  /** The most a rule asks for, as a percent of the order total. */
  maximumPercent?: number | null;
  /** Round the advance up to a multiple of this many whole units. */
  rounding?: number | null;
}

export interface CodAdvanceQuoteInput {
  config: CodAdvanceRuleConfig;
  currency: string;
  /** Everything the order charges, delivery included. */
  total: number;
  /** The delivery the order charges, after any free-shipping coupon. */
  delivery: number;
  /** The shopper's store credit on the order. It counts toward the advance. */
  storeCredit?: number | null;
  /** The least the chosen gateway can take (SSLCommerz takes nothing under 10 BDT). */
  gatewayMinimum?: number | null;
  /** An amount the shopper chose, where the store lets them pay more. */
  customAmount?: number | null;
}

export type CodAdvanceQuoteRefusal =
  /** Store credit pays for the whole order: there is nothing left to collect anywhere. */
  | "nothing_due"
  /** The gateway cannot take an amount this small and the order cannot reach its minimum. */
  | "below_gateway_minimum"
  /** The shopper chose less than the store asks for. */
  | "custom_below_minimum"
  /** The shopper chose more than the order costs. */
  | "custom_above_total"
  /** The advance pays for everything: that is a prepaid order, not cash on delivery. */
  | "covers_total";

export type CodAdvanceQuote =
  | {
      ok: true;
      /** What the rule asks for, before store credit. Zero means no advance at all. */
      ruleAmount: number;
      /** The part of the advance the shopper's store credit already paid. */
      creditCounted: number;
      /** What the gateway takes now. Zero means the order is plain cash on delivery. */
      online: number;
      /** The least the shopper may pay online; `online` unless they chose more. */
      minimumOnline: number;
      /** The most the shopper may pay online and still leave something for the door. */
      maximumOnline: number;
      /** What the door collects. */
      balance: number;
      /** The shopper chose the amount. */
      customized: boolean;
    }
  | { ok: false; reason: CodAdvanceQuoteRefusal; minimumOnline?: number; maximumOnline?: number };

const positive = (value: unknown): number => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
};

function roundUpTo(amount: number, step: number, currency: string): number {
  if (!(step > 0)) return quantizeToCurrency(amount, currency);
  return quantizeToCurrency(Math.ceil(amount / step - 1e-9) * step, currency);
}

function roundDownTo(amount: number, step: number, currency: string): number {
  if (!(step > 0)) return quantizeToCurrency(amount, currency);
  return quantizeToCurrency(Math.floor(amount / step + 1e-9) * step, currency);
}

/**
 * What the rule asks for on an order, before store credit: the rule's figure,
 * raised to the minimum, held under the cap, then rounded up to the store's
 * step — down again where the step would cross the cap. The cap wins over the
 * minimum: it is what keeps a small order from being asked for most of itself.
 */
export function codAdvanceRuleAmount(input: {
  config: CodAdvanceRuleConfig;
  currency: string;
  total: number;
  delivery: number;
}): number {
  const { config, currency } = input;
  const total = positive(input.total);
  if (!(total > 0)) return 0;
  const base =
    config.rule === "fixed"
      ? positive(config.amount)
      : config.rule === "percent"
        ? (total * Math.min(100, positive(config.percent))) / 100
        : positive(input.delivery);
  const withFloor = Math.max(base, positive(config.minimum));
  if (!(withFloor > 0)) return 0;
  const maximumPercent = Math.min(
    100,
    positive(config.maximumPercent) || COD_ADVANCE_DEFAULT_MAX_PERCENT,
  );
  const cap = quantizeToCurrency((total * maximumPercent) / 100, currency);
  const capped = Math.min(withFloor, cap);
  // Whole units unless the store rounds coarser: a courier is handed notes.
  const step = Math.max(1, positive(config.rounding));
  const rounded = roundUpTo(capped, step, currency);
  if (rounded <= cap) return rounded;
  const down = roundDownTo(cap, step, currency);
  return down > 0 ? down : quantizeToCurrency(capped, currency);
}

/**
 * The advance an order asks for, and how it divides between the shopper's
 * store credit, the gateway and the door.
 *
 * Store credit counts toward the advance: it is the shopper's money already
 * committed to the order, so a shopper whose credit covers the advance is not
 * sent to a gateway for nothing. The gateway's own minimum raises what is
 * taken online rather than refusing the sale, unless the order is too small to
 * reach it.
 */
export function quoteCodAdvance(input: CodAdvanceQuoteInput): CodAdvanceQuote {
  const { currency } = input;
  const total = quantizeToCurrency(positive(input.total), currency);
  const credit = quantizeToCurrency(Math.min(positive(input.storeCredit), total), currency);
  const payable = quantizeToCurrency(total - credit, currency);
  if (!(payable > 0)) return { ok: false, reason: "nothing_due" };

  const ruleAmount = codAdvanceRuleAmount({
    config: input.config,
    currency,
    total,
    delivery: input.delivery,
  });
  const creditCounted = quantizeToCurrency(Math.min(credit, ruleAmount), currency);
  let minimumOnline = quantizeToCurrency(Math.max(0, ruleAmount - creditCounted), currency);
  const gatewayMinimum = quantizeToCurrency(positive(input.gatewayMinimum), currency);
  if (minimumOnline > 0 && minimumOnline < gatewayMinimum) {
    minimumOnline = gatewayMinimum;
  }
  // The door has to be left something: an advance that pays for everything is
  // a prepaid order and goes through the gateway as one.
  const smallest = 1 / 10 ** currencyPriceScale(currency);
  const maximumOnline = quantizeToCurrency(payable - smallest, currency);
  if (minimumOnline > maximumOnline) {
    // Too small for the gateway when only its minimum pushed the advance over
    // the order; otherwise the rule itself asks for everything.
    return ruleAmount - creditCounted < payable
      ? { ok: false, reason: "below_gateway_minimum" }
      : { ok: false, reason: "covers_total" };
  }

  let online = minimumOnline;
  let customized = false;
  if (input.customAmount != null && Number.isFinite(Number(input.customAmount))) {
    const chosen = quantizeToCurrency(Number(input.customAmount), currency);
    if (chosen >= payable) {
      return { ok: false, reason: chosen > payable ? "custom_above_total" : "covers_total", minimumOnline, maximumOnline };
    }
    if (chosen < minimumOnline || (chosen > 0 && chosen < gatewayMinimum)) {
      return { ok: false, reason: "custom_below_minimum", minimumOnline, maximumOnline };
    }
    customized = chosen !== minimumOnline;
    online = chosen;
  }

  return {
    ok: true,
    ruleAmount,
    creditCounted,
    online,
    minimumOnline,
    maximumOnline,
    balance: quantizeToCurrency(payable - online, currency),
    customized,
  };
}

/**
 * Split `units` across `weights` by largest remainder, never giving a share
 * more than its capacity. Ties go to the bigger weight, then the earlier share.
 */
function splitUnits(units: number, weights: number[], capacity: number[]): number[] {
  const shares = weights.map(() => 0);
  let left = units;
  // Repeated because a capped share hands its excess back to the others.
  for (let round = 0; round < weights.length + 1 && left > 0; round += 1) {
    const open = weights
      .map((weight, index) => ({ index, weight: Math.max(0, weight), room: capacity[index]! - shares[index]! }))
      .filter((entry) => entry.room > 0);
    if (open.length === 0) break;
    const totalWeight = open.reduce((sum, entry) => sum + entry.weight, 0);
    const portions = open.map((entry) => ({
      ...entry,
      exact: totalWeight > 0 ? (left * entry.weight) / totalWeight : left / open.length,
    }));
    let given = 0;
    for (const entry of portions) {
      const take = Math.min(entry.room, Math.floor(entry.exact + 1e-9));
      shares[entry.index]! += take;
      given += take;
    }
    left -= given;
    const byFraction = portions
      .filter((entry) => capacity[entry.index]! - shares[entry.index]! > 0)
      .sort(
        (a, b) =>
          b.exact - Math.floor(b.exact + 1e-9) - (a.exact - Math.floor(a.exact + 1e-9)) ||
          b.weight - a.weight ||
          a.index - b.index,
      );
    for (const entry of byFraction) {
      if (left <= 0) break;
      shares[entry.index]! += 1;
      left -= 1;
    }
  }
  return shares;
}

/**
 * Each consignment's slice of the advance, so each courier collects its own
 * parcel's balance and no more.
 *
 * Split by what each consignment would otherwise collect at the door, so every
 * parcel carries some of the shopper's commitment and a parcel called off
 * gives back exactly its own part. On the delivery-charge rule each parcel
 * carries its own delivery first. Split in whole units when the advance is a
 * whole amount — a courier is handed notes, not paisa — and in the currency's
 * smallest unit otherwise. A share never exceeds its parcel's cash.
 *
 * Throws when the consignments cannot hold the advance at all, which a quote
 * from {@link quoteCodAdvance} never produces.
 */
export function allocateCodAdvance(params: {
  online: number;
  currency: string;
  rule: CodAdvanceRule;
  /** Per consignment: what its door would collect without the advance, and its delivery charge. */
  consignments: Array<{ cash: number; delivery: number }>;
}): number[] {
  const { currency, consignments } = params;
  const online = quantizeToCurrency(positive(params.online), currency);
  if (consignments.length === 0) return [];
  if (!(online > 0)) return consignments.map(() => 0);

  const minor = 1 / 10 ** currencyPriceScale(currency);
  const unit = Math.abs(online - Math.round(online)) < 1e-9 ? 1 : minor;
  const toUnits = (value: number) => Math.round(value / unit);
  const units = toUnits(online);
  const capacity = consignments.map((entry) =>
    Math.max(0, Math.floor(positive(entry.cash) / unit + 1e-9)),
  );
  if (capacity.reduce((sum, value) => sum + value, 0) < units) {
    throw new Error("The consignments cannot hold this advance");
  }

  const cashWeights = consignments.map((entry) => positive(entry.cash));
  let shares: number[];
  const deliveries = consignments.map((entry) => Math.floor(positive(entry.delivery) / unit + 1e-9));
  const deliveryUnits = deliveries.reduce((sum, value) => sum + value, 0);
  if (params.rule === "delivery_charge" && deliveryUnits > 0) {
    const base =
      units >= deliveryUnits
        ? deliveries.map((value, index) => Math.min(value, capacity[index]!))
        : splitUnits(units, deliveries, capacity);
    const baseUnits = base.reduce((sum, value) => sum + value, 0);
    const extra = splitUnits(
      units - baseUnits,
      cashWeights.map((weight, index) => Math.max(0, weight - base[index]! * unit)),
      capacity.map((room, index) => room - base[index]!),
    );
    shares = base.map((value, index) => value + extra[index]!);
  } else {
    shares = splitUnits(units, cashWeights, capacity);
  }
  return shares.map((value) => quantizeToCurrency(value * unit, currency));
}

type CodAdvanceOrderShape = {
  paymentMethod?: string | null;
  paymentStatus?: string | null;
  codAdvance?: { amount?: number | null; paidAt?: Date | string | null } | null;
  codBalanceAmount?: number | null;
};

/** An order sold as cash on delivery with an advance — whether or not the advance has arrived. */
export function isCodAdvanceOrder(order: CodAdvanceOrderShape | null | undefined): boolean {
  if (!order) return false;
  const method = String(order.paymentMethod || "").trim().toLowerCase();
  return (method === "cod" || method === "cash_on_delivery") && positive(order.codAdvance?.amount) > 0;
}

/**
 * Whether the advance has been paid. The order is written only once the
 * gateway proves the advance (the checkout attempt holds it before), so a
 * payment state past `pending` says the same as the stamp.
 */
export function codAdvancePaid(order: CodAdvanceOrderShape | null | undefined): boolean {
  if (!order || !isCodAdvanceOrder(order)) return false;
  if (order.codAdvance?.paidAt) return true;
  const status = String(order.paymentStatus || "pending").trim().toLowerCase();
  return status !== "pending" && status !== "expired";
}

/** The advance that paid for part of this consignment, when the advance has arrived. */
export function codAdvanceShareOf(
  order: CodAdvanceOrderShape | null | undefined,
  // `_id` too, so any consignment shape is accepted whether or not it carries a share.
  subOrder: { _id?: unknown; advanceShare?: number | null } | null | undefined,
): number {
  if (!codAdvancePaid(order)) return 0;
  return positive(subOrder?.advanceShare);
}

/** What the door collects on this order in all, nothing when it was sold without an advance. */
export function codBalanceOf(order: CodAdvanceOrderShape | null | undefined): number {
  return isCodAdvanceOrder(order) ? positive(order?.codBalanceAmount) : 0;
}

/**
 * What a receipt says of a cash-on-delivery advance once it has arrived: paid
 * online now, and what the courier collects. Null for any other order, and
 * for an advance not yet paid.
 */
export function codAdvanceReceipt(
  order: CodAdvanceOrderShape | null | undefined,
): { paidNow: number; dueOnDelivery: number } | null {
  if (!order || !codAdvancePaid(order)) return null;
  return { paidNow: positive(order.codAdvance?.amount), dueOnDelivery: codBalanceOf(order) };
}

/**
 * The payment state an order reaches once its gateway has the money asked for
 * at checkout: part-paid while a pre-order balance or a cash-on-delivery
 * balance is still to come, paid otherwise. One statement of the rule for
 * every finalizer, so a deposit and an advance can never read differently.
 */
export function capturedPaymentStatus(order: {
  preorderOutstandingAmount?: number | null;
  paymentMethod?: string | null;
  codAdvance?: { amount?: number | null } | null;
  codBalanceAmount?: number | null;
}): (typeof PAYMENT_STATUS)["PAID"] | (typeof PAYMENT_STATUS)["PARTIALLY_PAID"] {
  return Number(order.preorderOutstandingAmount || 0) > 0 || codBalanceOf(order) > 0
    ? PAYMENT_STATUS.PARTIALLY_PAID
    : PAYMENT_STATUS.PAID;
}

/**
 * The payment-method match for an order a mobile-money gateway paid: its own
 * method, or cash on delivery whose advance that gateway takes — the order it
 * writes before the prompt (`orderFirstPaymentFields`). Only ever beside the
 * gateway's own reference in the same query, which no other COD order holds.
 */
export function paidThroughMethodMatch(method: string): { $in: string[] } {
  return { $in: [method, "cod"] };
}
