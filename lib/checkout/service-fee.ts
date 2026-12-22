import { allocateMoney, quantizeToCurrency } from "@/lib/intl/money";
import {
  STANDARD_TAX_CLASS,
  classRatesAt,
  isTaxConfigured,
  isUntaxedClass,
  type StoredTaxSettings,
} from "@/lib/tax/tax-settings";
import { isRecord } from "@/lib/utils";

/**
 * The checkout's service fee (Settings → Online Store → Checkout): an amount
 * the store adds to an order, under a name of its own — "Service fee",
 * "Platform fee". Free of the database, so the checkout page, the server's
 * pricing, the card intent and the order builder all read the same rules.
 *
 * - A fixed amount, a percentage of the goods (after their discounts), or
 *   both, a percentage kept between an optional minimum and maximum. A store
 *   can waive it once the goods reach an amount of its choosing, whenever a
 *   coupon is used, and on an order collected in person.
 * - Charged once per checkout, whatever the quantities or number of sellers,
 *   and the same whichever way the shopper pays — a fee that changed with the
 *   payment method would be a surcharge.
 * - Never part of the subtotal, the coupon, the free-shipping threshold or any
 *   seller's earnings: it is the platform's (`SERVICE_FEE_INCOME`).
 * - Taxed at a class of its own (Settings → Tax), its tax kept on the fee and
 *   never in `order.tax`, which is the goods' tax line by line.
 * - Waived when nothing is bought (the goods are free, or a coupon took all of
 *   them) and on a pay-later pre-order, where checkout takes no money at all.
 *
 * Only a storefront or app checkout charges it: the till, admin and seller
 * manual orders never price through here.
 */

/** How the fee is worked out: a fixed amount, a share of the goods, or both added. */
export const SERVICE_FEE_MODES = ["fixed", "percent", "fixed_percent"] as const;
export type ServiceFeeMode = (typeof SERVICE_FEE_MODES)[number];

export interface ServiceFeeSettings {
  enabled: boolean;
  /** What the shopper sees. "" = the translated "Service fee". */
  label: string;
  /** The (i) line beside the fee. "" = the built-in one. */
  explanation: string;
  mode: ServiceFeeMode;
  /** The fixed part, in the store's currency. Kept while switched off. */
  amount: number;
  /** The share of the goods after their discounts, in percent (2.5 = 2.5%). */
  percent: number;
  /** For a fee with a percentage: never less than this. 0 = no floor. */
  minimum: number;
  /** For a fee with a percentage: never more than this. 0 = no cap. */
  maximum: number;
  /** No fee once the goods after their discounts reach this. 0 = always charged. */
  waiveAtOrAbove: number;
  /** No fee on an order that uses a coupon — any coupon, a seller's own and free shipping too. */
  waiveWithCoupon: boolean;
  /** No fee on an order collected in person. */
  waiveForPickup: boolean;
  /** A Settings → Tax class key; "exempt" or "zero" for no tax. */
  taxClass: string;
}

/** The parts of the settings that decide what is charged. */
export type ServiceFeeRule = Partial<
  Pick<
    ServiceFeeSettings,
    | "enabled"
    | "mode"
    | "amount"
    | "percent"
    | "minimum"
    | "maximum"
    | "waiveAtOrAbove"
    | "waiveWithCoupon"
    | "waiveForPickup"
  >
>;

export const SERVICE_FEE_LABEL_MAX = 40;
export const SERVICE_FEE_EXPLANATION_MAX = 200;
/** Far above any real fee in any currency; stops a stray paste of a phone number. */
export const SERVICE_FEE_AMOUNT_MAX = 100_000_000;
export const SERVICE_FEE_PERCENT_MAX = 100;

const TAX_CLASS_KEY = /^[a-z0-9][a-z0-9-]{0,39}$/;

export function getDefaultServiceFeeSettings(): ServiceFeeSettings {
  // Off: an upgrade never starts charging a store's shoppers on its own.
  return {
    enabled: false,
    label: "",
    explanation: "",
    mode: "fixed",
    amount: 0,
    percent: 0,
    minimum: 0,
    maximum: 0,
    waiveAtOrAbove: 0,
    waiveWithCoupon: false,
    waiveForPickup: false,
    taxClass: STANDARD_TAX_CLASS,
  };
}

const isServiceFeeMode = (value: unknown): value is ServiceFeeMode =>
  SERVICE_FEE_MODES.includes(value as ServiceFeeMode);

/** A money setting as stored: a positive number held to three places, else 0. */
const storedMoney = (value: unknown, max = SERVICE_FEE_AMOUNT_MAX) => {
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 ? Math.min(max, Math.round(amount * 1000) / 1000) : 0;
};

const modeOf = (rule: ServiceFeeRule | null | undefined): ServiceFeeMode =>
  isServiceFeeMode(rule?.mode) ? rule.mode : "fixed";
const usesAmount = (mode: ServiceFeeMode) => mode !== "percent";
const usesPercent = (mode: ServiceFeeMode) => mode !== "fixed";

/**
 * The stored settings, cleaned. An amount that is not a positive number is
 * kept as 0 rather than refused here — the save route refuses switching the
 * fee on without one, and a fee left on with 0 is simply not charged.
 */
export function normalizeServiceFeeSettings(value: unknown): ServiceFeeSettings {
  const defaults = getDefaultServiceFeeSettings();
  const source = isRecord(value) ? value : {};
  const taxClass = typeof source.taxClass === "string" ? source.taxClass.trim() : "";
  const percent = Number(source.percent);
  return {
    enabled: typeof source.enabled === "boolean" ? source.enabled : defaults.enabled,
    label: typeof source.label === "string" ? source.label.trim().slice(0, SERVICE_FEE_LABEL_MAX) : "",
    explanation:
      typeof source.explanation === "string"
        ? source.explanation.trim().slice(0, SERVICE_FEE_EXPLANATION_MAX)
        : "",
    // A fee saved before there was a choice is a fixed one.
    mode: isServiceFeeMode(source.mode) ? source.mode : defaults.mode,
    amount: storedMoney(source.amount),
    percent:
      Number.isFinite(percent) && percent > 0
        ? Math.min(SERVICE_FEE_PERCENT_MAX, Math.round(percent * 1000) / 1000)
        : 0,
    minimum: storedMoney(source.minimum),
    maximum: storedMoney(source.maximum),
    waiveAtOrAbove: storedMoney(source.waiveAtOrAbove),
    waiveWithCoupon: source.waiveWithCoupon === true,
    waiveForPickup: source.waiveForPickup === true,
    taxClass: TAX_CLASS_KEY.test(taxClass) ? taxClass : defaults.taxClass,
  };
}

/** Whether the rule has something to charge: the amount or the percentage its mode reads. */
function ruleCharges(rule: ServiceFeeRule | null | undefined): boolean {
  const mode = modeOf(rule);
  return (
    (usesAmount(mode) && Number(rule?.amount) > 0) ||
    (usesPercent(mode) && Number(rule?.percent) > 0)
  );
}

/** Switched on with something to charge. */
export function serviceFeeActive(settings: ServiceFeeRule | null | undefined): boolean {
  return Boolean(settings?.enabled) && ruleCharges(settings);
}

/**
 * Switched on but with nothing to charge — a save the editor would have
 * refused, so a hand-edited database. Checkout treats it as off; the editor
 * warns about it.
 */
export function serviceFeeMisconfigured(settings: ServiceFeeRule | null | undefined): boolean {
  return Boolean(settings?.enabled) && !ruleCharges(settings);
}

export type ServiceFeeSaveProblem =
  | "amount_required"
  | "percent_required"
  | "amount_or_percent_required"
  | "amount_too_large"
  | "percent_too_large"
  | "minimum_above_maximum";

const SERVICE_FEE_SAVE_MESSAGES: Record<ServiceFeeSaveProblem, string> = {
  amount_required: "Enter a service fee above zero, or switch the fee off.",
  percent_required: "Enter a percentage above zero, or switch the fee off.",
  amount_or_percent_required: "Enter an amount or a percentage above zero, or switch the fee off.",
  amount_too_large: "That service fee is too large.",
  percent_too_large: "A percentage fee can be at most 100%.",
  minimum_above_maximum: "The minimum fee is above the maximum.",
};

/** Why a save of the fee is refused, or null. The editor names it in the store's language. */
export function serviceFeeSaveProblem(value: unknown): ServiceFeeSaveProblem | null {
  const source = isRecord(value) ? value : {};
  if (source.enabled !== true) return null;
  const mode = isServiceFeeMode(source.mode) ? source.mode : "fixed";
  const number = (input: unknown) => (Number.isFinite(Number(input)) ? Number(input) : 0);
  const amount = usesAmount(mode) ? number(source.amount) : 0;
  const percent = usesPercent(mode) ? number(source.percent) : 0;
  if (mode === "fixed" && !(amount > 0)) return "amount_required";
  if (mode === "percent" && !(percent > 0)) return "percent_required";
  if (mode === "fixed_percent" && !(amount > 0) && !(percent > 0)) return "amount_or_percent_required";
  if ([amount, number(source.minimum), number(source.maximum), number(source.waiveAtOrAbove)].some((value) => value > SERVICE_FEE_AMOUNT_MAX)) {
    return "amount_too_large";
  }
  if (percent > SERVICE_FEE_PERCENT_MAX) return "percent_too_large";
  const minimum = number(source.minimum);
  const maximum = number(source.maximum);
  if (usesPercent(mode) && minimum > 0 && maximum > 0 && minimum > maximum) return "minimum_above_maximum";
  return null;
}

export function serviceFeeSaveError(value: unknown): string | null {
  const problem = serviceFeeSaveProblem(value);
  return problem ? SERVICE_FEE_SAVE_MESSAGES[problem] : null;
}

/**
 * The rate (fraction) the fee is taxed at now: its class's rate in the
 * store's region, the store's rate for a class with no rate of its own (as a
 * product on it would be), and the store's rate before Tax is set up.
 */
export function serviceFeeTaxRate(
  source: { tax?: StoredTaxSettings | null; orders?: { taxRate?: number | null } | null } | null | undefined,
  taxClass: string,
  at: number = Date.now(),
): number {
  if (isUntaxedClass(taxClass)) return 0;
  const storeRate = Math.max(0, Number(source?.orders?.taxRate) || 0);
  const tax = source?.tax ?? null;
  if (!isTaxConfigured(tax)) return storeRate;
  return classRatesAt(tax, at).get(taxClass) ?? storeRate;
}

/**
 * Placing found a fee other than the one the page showed — the admin changed
 * it while the shopper was checking out. Nothing was charged or written; the
 * page shows the new total and lets the shopper decide again. Kept here, free
 * of server imports, because the checkout page reads the reason too.
 */
export const SERVICE_FEE_CHANGED_REASON = "service_fee_changed";

export const SERVICE_FEE_CHANGED_MESSAGE =
  "The service fee has changed. Review the updated total, then place your order again.";

/**
 * The fee as the storefront may read it: on only with something to charge,
 * its rule so the page can price the goods it holds, and the rate its tax is
 * worked out at.
 */
export interface PublicServiceFee {
  enabled: boolean;
  label: string;
  explanation: string;
  mode: ServiceFeeMode;
  amount: number;
  percent: number;
  minimum: number;
  maximum: number;
  waiveAtOrAbove: number;
  waiveWithCoupon: boolean;
  waiveForPickup: boolean;
  /** Fraction. */
  taxRate: number;
}

export function toPublicServiceFee(
  settings: ServiceFeeSettings | null | undefined,
  taxRate: number,
): PublicServiceFee {
  const fee = settings ?? getDefaultServiceFeeSettings();
  return {
    enabled: serviceFeeActive(fee),
    label: fee.label,
    explanation: fee.explanation,
    mode: fee.mode,
    amount: fee.amount,
    percent: fee.percent,
    minimum: fee.minimum,
    maximum: fee.maximum,
    waiveAtOrAbove: fee.waiveAtOrAbove,
    waiveWithCoupon: fee.waiveWithCoupon,
    waiveForPickup: fee.waiveForPickup,
    taxRate: Math.max(0, Number(taxRate) || 0),
  };
}

/** The fee settings a `service_fee_changed` refusal carries, or null for another refusal. */
export function serviceFeeChangedSettings(body: unknown): PublicServiceFee | null {
  const details = (body as { details?: { reason?: unknown; serviceFee?: unknown } } | null)?.details;
  if (details?.reason !== SERVICE_FEE_CHANGED_REASON) return null;
  const fee = isRecord(details.serviceFee) ? details.serviceFee : {};
  const rule = normalizeServiceFeeSettings(fee);
  return {
    enabled: fee.enabled === true,
    label: typeof fee.label === "string" ? fee.label : "",
    explanation: typeof fee.explanation === "string" ? fee.explanation : "",
    mode: rule.mode,
    amount: Math.max(0, Number(fee.amount) || 0),
    percent: rule.percent,
    minimum: rule.minimum,
    maximum: rule.maximum,
    waiveAtOrAbove: rule.waiveAtOrAbove,
    waiveWithCoupon: rule.waiveWithCoupon,
    waiveForPickup: rule.waiveForPickup,
    taxRate: Math.max(0, Number(fee.taxRate) || 0),
  };
}

/**
 * The fee the rule asks of these goods (what the shopper pays for them after
 * their discounts), before any waiver: the fixed part plus the percentage,
 * a fee with a percentage held between its minimum and maximum.
 */
export function serviceFeeFor(rule: ServiceFeeRule | null | undefined, goods: number, currency: string): number {
  const mode = modeOf(rule);
  const base = Math.max(0, Number(goods) || 0);
  let fee =
    (usesAmount(mode) ? Math.max(0, Number(rule?.amount) || 0) : 0) +
    (usesPercent(mode) ? (base * Math.max(0, Number(rule?.percent) || 0)) / 100 : 0);
  if (usesPercent(mode)) {
    const minimum = Math.max(0, Number(rule?.minimum) || 0);
    const maximum = Math.max(0, Number(rule?.maximum) || 0);
    if (minimum > 0) fee = Math.max(fee, minimum);
    if (maximum > 0) fee = Math.min(fee, maximum);
  }
  return quantizeToCurrency(fee, currency);
}

/**
 * How much more the goods need for the fee to be waived — the cart's "add X
 * more and there is no fee" — or null when no waiver is in reach.
 */
export function serviceFeeWaiverGap(
  rule: ServiceFeeRule | null | undefined,
  goods: number,
  currency: string,
): number | null {
  if (!serviceFeeActive(rule)) return null;
  const threshold = Math.max(0, Number(rule?.waiveAtOrAbove) || 0);
  const base = Math.max(0, Number(goods) || 0);
  if (!(threshold > 0) || !(base > 0)) return null;
  const gap = quantizeToCurrency(threshold - base, currency);
  return gap > 0 ? gap : null;
}

export const SERVICE_FEE_WAIVERS = ["free_goods", "pay_later_preorder", "threshold", "coupon", "pickup"] as const;
export type ServiceFeeWaiver = (typeof SERVICE_FEE_WAIVERS)[number];

/** The fee as one order will carry it. */
export interface PricedServiceFee {
  /** What the settings asked for when the order was priced. */
  configured: number;
  /** What is charged, before its tax: 0 when waived. */
  amount: number;
  tax: number;
  /** Fraction. */
  taxRate: number;
  /** "" = the translated "Service fee". */
  label: string;
  waivedReason?: ServiceFeeWaiver;
}

/**
 * The fee on one checkout, or null when the store charges none.
 *
 * `goods` is what the shopper pays for the goods after their discounts;
 * `payLaterPreorder` is a pre-order with nothing to pay at checkout, whose
 * card is only saved; `couponApplied` and `pickup` say whether the order uses
 * a coupon and is collected in person, which the store may waive it for.
 */
export function priceServiceFee(params: {
  settings: (ServiceFeeRule & { label?: string }) | null | undefined;
  goods: number;
  payLaterPreorder?: boolean;
  couponApplied?: boolean;
  pickup?: boolean;
  taxRate: number;
  currency: string;
}): PricedServiceFee | null {
  const { settings, currency } = params;
  if (!settings || !serviceFeeActive(settings)) return null;
  const goods = Math.max(0, Number(params.goods) || 0);
  const configured = serviceFeeFor(settings, goods, currency);
  const taxRate = Math.max(0, Number(params.taxRate) || 0);
  const base = { configured, taxRate, label: settings.label || "" };
  if (!(goods > 0)) {
    return { ...base, amount: 0, tax: 0, waivedReason: "free_goods" };
  }
  // A percentage of very little can come to less than the currency's smallest coin.
  if (!(configured > 0)) return null;
  const threshold = Math.max(0, Number(settings.waiveAtOrAbove) || 0);
  if (threshold > 0 && goods >= threshold) {
    return { ...base, amount: 0, tax: 0, waivedReason: "threshold" };
  }
  if (settings.waiveWithCoupon && params.couponApplied) {
    return { ...base, amount: 0, tax: 0, waivedReason: "coupon" };
  }
  if (settings.waiveForPickup && params.pickup) {
    return { ...base, amount: 0, tax: 0, waivedReason: "pickup" };
  }
  if (params.payLaterPreorder) {
    return { ...base, amount: 0, tax: 0, waivedReason: "pay_later_preorder" };
  }
  return { ...base, amount: configured, tax: quantizeToCurrency(configured * taxRate, currency) };
}

/** The fee and its tax together: what it adds to the total. */
export function serviceFeeCharge(fee: Pick<PricedServiceFee, "amount" | "tax"> | null | undefined): number {
  if (!fee) return 0;
  return Math.max(0, Number(fee.amount) || 0) + Math.max(0, Number(fee.tax) || 0);
}

/** An order's fee lines as stored on it (`Order.fees`). */
export interface OrderFeeLine {
  code: "service";
  label?: string;
  configured?: number;
  amount: number;
  tax?: number;
  taxRate?: number;
  waivedReason?: ServiceFeeWaiver;
}

/** Anything carrying fee lines — a full order, a lean projection, a DTO. */
type FeeLineLike = { amount?: number | null; tax?: number | null; label?: string | null } | null | undefined;
type FeeCarrier = { fees?: ReadonlyArray<FeeLineLike> | null } | null | undefined;

/** Everything an order charged in fees, their tax included. */
export function orderFeesTotal(order: FeeCarrier): number {
  return (order?.fees ?? []).reduce(
    (sum, line) => sum + Math.max(0, Number(line?.amount) || 0) + Math.max(0, Number(line?.tax) || 0),
    0,
  );
}

/** The fees' own tax, which `order.tax` does not hold. */
export function orderFeesTax(order: FeeCarrier): number {
  return (order?.fees ?? []).reduce((sum, line) => sum + Math.max(0, Number(line?.tax) || 0), 0);
}

/** The fee lines a shopper is shown: the ones that charged something. */
export function chargedFeeLines<T extends FeeLineLike>(fees: ReadonlyArray<T> | null | undefined): NonNullable<T>[] {
  return (fees ?? []).filter((line): line is NonNullable<T> => Number(line?.amount) > 0);
}

/** The order's fee line as stored from a priced fee. */
export function feeLineOf(fee: PricedServiceFee): OrderFeeLine {
  return {
    code: "service",
    label: fee.label,
    configured: fee.configured,
    amount: fee.amount,
    tax: fee.tax,
    taxRate: fee.taxRate,
    ...(fee.waivedReason ? { waivedReason: fee.waivedReason } : {}),
  };
}

/**
 * The fee and its tax spread over the consignments by what each sells, in
 * whole minor units, so the parts add up to the order's. Each consignment's
 * courier collects its part on cash on delivery, and a consignment called off
 * gives back only its part.
 */
export function splitServiceFee(
  fee: Pick<PricedServiceFee, "amount" | "tax"> | null | undefined,
  weights: number[],
  currency: string,
): Array<{ amount: number; tax: number }> {
  if (!weights.length) return [];
  const amount = Math.max(0, Number(fee?.amount) || 0);
  const tax = Math.max(0, Number(fee?.tax) || 0);
  const amounts = amount > 0 ? allocateMoney(amount, weights, currency) : weights.map(() => 0);
  const taxes = tax > 0 ? allocateMoney(tax, weights, currency) : weights.map(() => 0);
  return weights.map((_, index) => ({ amount: amounts[index] ?? 0, tax: taxes[index] ?? 0 }));
}

/**
 * A priced fee as a card payment's metadata carries it to the order built
 * when the money lands — so the order records the fee that was charged, not
 * the one the settings say by then. Empty when there is none.
 */
export function encodeServiceFeeMetadata(fee: PricedServiceFee | null | undefined): string {
  if (!fee) return "";
  return JSON.stringify({
    c: fee.configured,
    a: fee.amount,
    t: fee.tax,
    r: fee.taxRate,
    l: fee.label,
    ...(fee.waivedReason ? { w: fee.waivedReason } : {}),
  });
}

/** `encodeServiceFeeMetadata`, read back; null when absent or unreadable. */
export function decodeServiceFeeMetadata(value: unknown): PricedServiceFee | null {
  if (typeof value !== "string" || !value) return null;
  try {
    const parsed = JSON.parse(value) as Record<string, unknown>;
    const number = (input: unknown) => (Number.isFinite(Number(input)) ? Math.max(0, Number(input)) : 0);
    const waived = SERVICE_FEE_WAIVERS.find((reason) => reason === parsed.w);
    return {
      configured: number(parsed.c),
      amount: number(parsed.a),
      tax: number(parsed.t),
      taxRate: number(parsed.r),
      label: typeof parsed.l === "string" ? parsed.l.slice(0, SERVICE_FEE_LABEL_MAX) : "",
      ...(waived ? { waivedReason: waived } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Writes each consignment's part of the fee onto it (`feeShare`,
 * `feeTaxShare`), weighted by the goods it sells after their discounts. A fee
 * of 0 — none, or waived — writes nothing.
 */
export function applyServiceFeeToSubOrders(
  subOrders: Array<{ subtotal?: number; couponDiscount?: number; feeShare?: number; feeTaxShare?: number }>,
  fee: Pick<PricedServiceFee, "amount" | "tax"> | null | undefined,
  currency: string,
): void {
  if (!subOrders.length || !(serviceFeeCharge(fee) > 0)) return;
  const weights = subOrders.map((sub) =>
    Math.max(0, (Number(sub.subtotal) || 0) - (Number(sub.couponDiscount) || 0)),
  );
  const shares = splitServiceFee(fee, weights, currency);
  subOrders.forEach((sub, index) => {
    const share = shares[index] ?? { amount: 0, tax: 0 };
    if (share.amount > 0) sub.feeShare = share.amount;
    if (share.tax > 0) sub.feeTaxShare = share.tax;
  });
}
