import "server-only";

import { Types } from "mongoose";
import { ORDER_STATUS, PAYMENT_STATUS } from "@/config/app.config";
import { ConflictError, ValidationError } from "@/lib/api/errors";
import { quantizeToCurrency } from "@/lib/intl/money";
import { quoteCodAdvance, type CodAdvanceRefusalPolicy } from "@/lib/payments/cod-advance";
import {
  COD_ADVANCE_CHANGED_REASON,
  codAdvanceGatewayMinimum,
  codAdvanceOffer,
  codAdvanceRuleConfig,
  resolveCodAdvanceSettings,
  type CodAdvanceGateway,
  type CodAdvanceOffer,
  type CodAdvanceSettings as CodAdvanceSettingsShape,
} from "@/lib/payments/cod-advance-settings";
import { codAdvanceAvailableGateways } from "@/lib/payments/checkout-gateways";
import type { ISettings } from "@/models/settings.model";

/**
 * The cash-on-delivery advance a checkout asks for, decided on the server.
 *
 * The page prices it with the same pure rules (lib/payments/cod-advance-settings.ts)
 * and says which gateway the shopper picked and what advance it showed; this
 * prices it again from the cart as it stands and refuses an order whose
 * advance moved, the way the service fee is guarded.
 */

export { COD_ADVANCE_CHANGED_REASON };
export const COD_ADVANCE_CHANGED_MESSAGE =
  "The advance for cash on delivery has changed. Check the new amount and place the order again.";
export const COD_ADVANCE_REQUIRED_MESSAGE =
  "Cash on delivery for this order needs part paid online now. Check the amount and place the order again.";

/**
 * Whether this shopper's history asks for the advance in optional mode: a
 * parcel of theirs came back undelivered as often as the store allows, or
 * this is their first order. Matched by their account, their email and the
 * phone they deliver to — a guest who refused before is the same person.
 * Nothing to match by is a first order.
 */
export async function codAdvanceHistoryRequires(
  settings: Pick<CodAdvanceSettingsShape, "requireAfterRefusals" | "requireOnFirstOrder">,
  shopper?: { userId?: string | null; email?: string | null; phone?: string | null },
): Promise<boolean> {
  if (!(settings.requireAfterRefusals > 0) && !settings.requireOnFirstOrder) return false;
  const who: Record<string, unknown>[] = [];
  if (shopper?.userId && Types.ObjectId.isValid(shopper.userId)) {
    who.push({ customerId: new Types.ObjectId(shopper.userId) });
  }
  const email = String(shopper?.email || "").trim().toLowerCase();
  if (email) who.push({ guestEmail: email });
  const phone = String(shopper?.phone || "").trim();
  if (phone) who.push({ "shippingAddress.phone": phone });
  if (who.length === 0) return settings.requireOnFirstOrder;

  const { Order } = await import("@/models/order.model");
  const [refusals, earlier] = await Promise.all([
    settings.requireAfterRefusals > 0
      ? Order.countDocuments({
          $or: who,
          "subOrders.returnToSender.reportedAt": { $exists: true },
        })
      : Promise.resolve(0),
    settings.requireOnFirstOrder
      ? Order.exists({
          $or: who,
          status: { $ne: ORDER_STATUS.CANCELLED },
          paymentStatus: {
            $in: [PAYMENT_STATUS.PAID, PAYMENT_STATUS.PARTIALLY_REFUNDED, PAYMENT_STATUS.REFUNDED],
          },
        })
      : Promise.resolve(true),
  ]);
  return (
    (settings.requireAfterRefusals > 0 && refusals >= settings.requireAfterRefusals) ||
    (settings.requireOnFirstOrder && !earlier)
  );
}

/** The advance this order takes, as it will be written on the order. */
export interface CodAdvanceSelection {
  gateway: CodAdvanceGateway;
  /** What the gateway takes now. */
  online: number;
  /** The part of the rule's advance the shopper's store credit paid. */
  creditCounted: number;
  /** What the rule asked for, before store credit. */
  ruleAmount: number;
  /** What the doors collect in all. */
  balance: number;
  required: boolean;
  customized: boolean;
  refusalPolicy: CodAdvanceRefusalPolicy;
  rule: ReturnType<typeof codAdvanceRuleConfig>;
  explanation: string;
  /** Store credit promised for paying it online, given once the order is delivered; 0 none. */
  incentiveCredit: number;
}

/**
 * What an order written before its money (mobile money) says about how it is
 * paid: the cash-on-delivery order it is, awaiting the advance this gateway
 * takes — or, with no advance, the gateway's own order as before.
 */
export function orderFirstPaymentFields(
  draft: { codAdvance?: CodAdvanceSelection | null; settings: { general?: { defaultCurrency?: string | null } | null } },
  method: string,
) {
  return draft.codAdvance
    ? {
        paymentMethod: "cod",
        codAdvance: codAdvanceSnapshot(draft.codAdvance, draft.settings.general?.defaultCurrency || "USD"),
      }
    : { paymentMethod: method };
}

/** The order's `codAdvance` snapshot, from the selection. Its share per parcel is the document's to split. */
export function codAdvanceSnapshot(selection: CodAdvanceSelection, currency: string) {
  return {
    amount: selection.online,
    creditCounted: selection.creditCounted,
    ruleAmount: selection.ruleAmount,
    currency,
    gateway: selection.gateway,
    mode: selection.required ? ("required" as const) : ("optional" as const),
    ...(selection.customized ? { customized: true } : {}),
    rule: {
      kind: selection.rule.rule,
      ...(selection.rule.amount ? { amount: selection.rule.amount } : {}),
      ...(selection.rule.percent ? { percent: selection.rule.percent } : {}),
      ...(selection.rule.minimum ? { minimum: selection.rule.minimum } : {}),
      ...(selection.rule.maximumPercent ? { maximumPercent: selection.rule.maximumPercent } : {}),
      ...(selection.rule.rounding ? { rounding: selection.rule.rounding } : {}),
    },
    refusalPolicy: selection.refusalPolicy,
    ...(selection.explanation ? { policyText: selection.explanation } : {}),
    ...(selection.incentiveCredit > 0 ? { incentiveCredit: selection.incentiveCredit } : {}),
  };
}

const UNAVAILABLE_MESSAGE: Record<string, string> = {
  no_gateway:
    "Cash on delivery needs part of the order paid online now, and no way of paying it is available. Choose another way to pay.",
  covers_total:
    "Cash on delivery would need this whole order paid online now. Pay for it online instead.",
};

export async function resolveCheckoutCodAdvance(params: {
  settings: Pick<ISettings, "payment" | "general" | "shipping">;
  quote: boolean;
  paymentMethod?: string;
  request?: { gateway: CodAdvanceGateway; amount?: number; shown?: number };
  /** Everything the order charges, delivery included. */
  total: number;
  /** The delivery charged, after any free-shipping coupon. */
  delivery: number;
  /** Store credit and points applied to the order. */
  storeCredit: number;
  currency: string;
  /** The sellers whose consignments the order will have. */
  vendorIds: string[];
  hasPreorder: boolean;
  /**
   * Collected at a branch rather than delivered: no courier, so no refused
   * parcel for an advance to cover — the counter takes the whole payment.
   */
  pickup: boolean;
  /** A product on the cart asks for the advance (`Product.codAdvanceRequired`). */
  productRequired?: boolean;
  /** Who is buying, for the history rules (`requireAfterRefusals`, `requireOnFirstOrder`). */
  shopper?: { userId?: string | null; email?: string | null; phone?: string | null };
}): Promise<{ offer: CodAdvanceOffer; selection: CodAdvanceSelection | null }> {
  const settings = resolveCodAdvanceSettings(params.settings.payment?.cod?.advance);
  const availableGateways = codAdvanceAvailableGateways(params.settings);
  // The refusal carries the settings the server priced with, so the page
  // re-prices from them rather than from its cached copy.
  const changed = (
    codAdvance: { online: number; balance: number } | null,
    offerReason?: string,
    required?: boolean,
  ) =>
    new ConflictError(
      required ? COD_ADVANCE_REQUIRED_MESSAGE : COD_ADVANCE_CHANGED_MESSAGE,
      {
        reason: COD_ADVANCE_CHANGED_REASON,
        codAdvance,
        ...(offerReason ? { offerReason } : {}),
        ...(required ? { required: true } : {}),
        settings: { ...settings, availableGateways },
      },
    );
  const none = { offer: { offered: false, codUnavailable: false, reason: "off" } as CodAdvanceOffer, selection: null };
  if (
    settings.mode === "off" ||
    params.hasPreorder ||
    params.pickup ||
    params.settings.payment?.cod?.enabled === false
  ) {
    if (!params.quote && params.request) throw changed(null, "off");
    return none;
  }

  const historyRequires =
    settings.mode === "optional" ? await codAdvanceHistoryRequires(settings, params.shopper) : false;
  const requiredFor = params.productRequired === true || historyRequires;
  const offer = codAdvanceOffer({
    settings,
    currency: params.currency,
    total: params.total,
    delivery: params.delivery,
    storeCredit: params.storeCredit,
    availableGateways,
    chosenGateway: params.request?.gateway,
    customAmount: params.request?.amount,
    requiredFor,
  });

  const choose = (): CodAdvanceSelection | null => {
    if (!offer.offered || !params.request) return null;
    const gateway = params.request.gateway;
    if (!offer.gateways.includes(gateway)) {
      if (params.quote) return null;
      throw new ValidationError({ codAdvance: ["This way of paying the advance is not available."] });
    }
    if (params.request.amount != null && !offer.allowCustomAmount && !params.quote) {
      throw new ValidationError({ codAdvance: ["The store sets the advance for this order."] });
    }
    const quote = quoteCodAdvance({
      config: codAdvanceRuleConfig(settings),
      currency: params.currency,
      total: params.total,
      delivery: params.delivery,
      storeCredit: params.storeCredit,
      gatewayMinimum: codAdvanceGatewayMinimum(gateway, params.currency),
      customAmount: offer.allowCustomAmount ? params.request.amount : undefined,
    });
    if (!quote.ok) {
      if (params.quote) return null;
      throw new ValidationError({
        codAdvance: [
          quote.reason === "custom_below_minimum"
            ? `Pay at least ${quote.minimumOnline} now.`
            : `Pay less than the whole order now — at most ${quote.maximumOnline}.`,
        ],
      });
    }
    return {
      gateway,
      online: quote.online,
      creditCounted: quote.creditCounted,
      ruleAmount: quote.ruleAmount,
      balance: quote.balance,
      required: offer.required,
      customized: quote.customized,
      refusalPolicy: settings.refusalPolicy,
      rule: codAdvanceRuleConfig(settings),
      explanation: settings.explanation,
      incentiveCredit: quantizeToCurrency(settings.incentiveCredit, params.currency),
    };
  };

  if (params.quote) return { offer, selection: choose() };
  if (params.paymentMethod !== "cod") {
    if (params.request) {
      throw new ValidationError({ codAdvance: ["An advance is paid only on cash on delivery."] });
    }
    return { offer, selection: null };
  }

  if (!offer.offered) {
    if (offer.codUnavailable) {
      throw new ValidationError({
        paymentMethod: [UNAVAILABLE_MESSAGE[offer.reason] || UNAVAILABLE_MESSAGE.no_gateway],
      });
    }
    if (params.request) throw changed(null, offer.reason);
    return { offer, selection: null };
  }
  if (!params.request) {
    if (offer.required) {
      // Required by what the page cannot know — a product's flag, the
      // shopper's history: told as a figure to show, so it asks for it.
      if (requiredFor && settings.mode !== "required") {
        throw changed(
          { online: offer.quote.online, balance: offer.quote.balance },
          undefined,
          true,
        );
      }
      throw new ValidationError({
        codAdvance: ["Pay the advance online to place this order with cash on delivery."],
      });
    }
    return { offer, selection: null };
  }

  const selection = choose();
  if (
    selection &&
    params.request.shown !== undefined &&
    quantizeToCurrency(params.request.shown, params.currency) !== selection.online
  ) {
    throw changed({ online: selection.online, balance: selection.balance });
  }
  return { offer, selection };
}

type CodAdvanceSnapshotValue = ReturnType<typeof codAdvanceSnapshot>;

/**
 * The advance as a card payment carries it to the order Stripe's capture
 * builds (lib/payments/stripe-orders.ts): everything but the shopper-facing
 * sentence, which Stripe's 500-character metadata values cannot be trusted to
 * hold and which the order reads from the settings instead.
 */
export function encodeCodAdvanceMetadata(snapshot: CodAdvanceSnapshotValue): string {
  const { policyText: _policyText, ...rest } = snapshot as CodAdvanceSnapshotValue & { policyText?: string };
  void _policyText;
  return JSON.stringify(rest);
}

/** The advance off a card payment's metadata, or null when it carries none or a broken one. */
export function decodeCodAdvanceMetadata(value: string | undefined | null): CodAdvanceSnapshotValue | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<CodAdvanceSnapshotValue>;
    if (!(Number(parsed.amount) > 0) || !parsed.rule?.kind) return null;
    return parsed as CodAdvanceSnapshotValue;
  } catch {
    return null;
  }
}
