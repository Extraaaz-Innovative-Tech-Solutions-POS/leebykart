import {
  fromStripeAmount,
  getStripeForSecretKey,
  isStripeSecretKeyConfigured,
  toStripeAmount,
} from "@/lib/payments/stripe";
import {
  capturePayPalOrder as _capturePayPalOrder,
  getPayPalOrderRefundable,
  refundPayPalCapture,
  type PayPalCredentials,
  type PayPalMode,
} from "@/lib/payments/paypal";
import {
  getRazorpayCredentials,
  isRazorpayConfigured,
  refundRazorpayPayment,
} from "@/lib/payments/razorpay";
import {
  getPaystackCredentials,
  isPaystackConfigured,
  refundPaystackTransaction,
} from "@/lib/payments/paystack";
import {
  getPesapalCredentials,
  refundPesapalTransaction,
} from "@/lib/payments/pesapal";
import {
  buildSslcommerzRefundTransId,
  getSslcommerzCredentials,
  refundSslcommerzPayment,
  sslcommerzApiConnectOf,
} from "@/lib/payments/sslcommerz";
import {
  buildPaymateRefundKey,
  getPaymateCredentials,
  getPaymatePayment,
  paymateRefundAllowed,
  refundPaymatePayment,
  toPaymateMinor,
  type PaymateCredentials,
} from "@/lib/payments/paymate";
import {
  resolveBkashCredentials,
  resolvePaymateCredentials,
  resolvePesapalCredentials,
  resolveSslcommerzCredentials,
} from "@/lib/settings/credentials";
import {
  BkashApiError,
  getBkashCredentials,
  queryBkashPayment,
  queryBkashRefunds,
  refundBkashPayment,
  type BkashCredentials,
  type BkashRefund,
} from "@/lib/payments/bkash";
import { GatewayApiError } from "@/lib/payments/gateway-api-error";
import { markRefundNotSent } from "@/lib/orders/refund-outcome";
import { getSettings } from "@/models/settings.model";
import { refundSettlesOutOfBand } from "@/lib/returns/refund-settlement";
import {
  bkashTrxIdFromBalanceReference,
  isBkashBalanceReference,
  isOfflineBalanceReference,
  isPayPalBalanceReference,
  isPaymateBalanceReference,
  isSslcommerzBalanceReference,
  isStripeBalanceReference,
  payPalCaptureIdFromBalanceReference,
  paymateTranIdFromBalanceReference,
  sslcommerzTranIdFromBalanceReference,
} from "@/lib/payments/preorder-balance-reference";
import { byGatewayRef, gatewayRef } from "@/lib/payments/gateway-refs";

// Reference unused import to keep tree-shaking happy without breaking types.
void _capturePayPalOrder;

type RefundGatewayResult = {
  /** Whether the gateway was actually called. */
  gatewayCalled: boolean;
  /** Provider that handled the refund (or "manual" if recorded only). */
  provider: string;
  /** Provider-specific refund identifier, when available. */
  externalRefundId?: string;
  /**
   * Every gateway refund this call raised, when it took more than one.
   *
   * A deposit-mode pre-order is settled by TWO Stripe charges — the deposit
   * taken at checkout and the balance taken later — so a refund that is larger
   * than the deposit has to reach both. The caller records them all against
   * the one refund row it writes, which is what stops the gateway's own
   * `charge.refunded` webhook from recording the second one a second time.
   */
  externalRefundIds?: string[];
  /** Individual evidence for split charges/providers; an aggregate last status cannot settle them. */
  refundReports?: Array<{ id: string; provider: string; amount: number; status: string }>;
  /** Provider-specific refund status string, when available. */
  status?: string;
};

export type OrderRefundContext = {
  /** The order, for what its own books say each of its payments can still give back. */
  _id?: unknown;
  paymentMethod?: string;
  channel?: string;
  paymentId?: string;
  stripePaymentIntentId?: string;
  /** The second Stripe charge on a deposit-mode pre-order — see below. */
  preorderBalancePaymentIntentId?: string;
  paypalCaptureId?: string;
  /** The checkout's PayPal order — asked how much of the deposit is refundable. */
  paypalOrderId?: string;
  /** The PayPal order that collected the balance, when PayPal collected it. */
  preorderBalancePaypalOrderId?: string;
  razorpayPaymentId?: string;
  paystackTransactionId?: string;
  pesapalConfirmationCode?: string;
  /** SSLCommerz's bank transaction id — what a refund is asked for by. */
  sslcommerzBankTranId?: string;
  /** The PayMate payment — what a refund is asked for by. */
  paymatePaymentId?: string;
  /** bKash's payment and transaction ids — a refund names both. */
  bkashPaymentId?: string;
  bkashTrxId?: string;
  currency?: string;
  /**
   * The online advance on a cash-on-delivery order (lib/payments/cod-advance.ts)
   * — the one part of such an order a gateway holds. Present, a refund goes
   * back through that gateway, up to what it took; the cash a door collected
   * goes back the way it came.
   */
  codAdvance?: {
    amount?: number | null;
    gateway?: string | null;
    paidAt?: Date | string | null;
  } | null;
  /**
   * The rest of such an order, paid online before it shipped
   * (lib/payments/cod-balance.ts): a second payment, on its own gateway, that
   * a refund draws on before the advance.
   */
  codBalancePayment?: {
    gateway?: string | null;
    amount?: number | null;
    paidAt?: Date | string | null;
    stripePaymentIntentId?: string | null;
    paypalCaptureId?: string | null;
    paypalOrderId?: string | null;
    sslcommerzBankTranId?: string | null;
    bkashPaymentId?: string | null;
    bkashTrxId?: string | null;
    paymatePaymentId?: string | null;
    razorpayPaymentId?: string | null;
    paystackTransactionId?: string | null;
    pesapalConfirmationCode?: string | null;
  } | null;
};

/** The gateway holding a cash-on-delivery order's advance, when a refund should go back through it. */
function codAdvanceRefundGateway(order: OrderRefundContext, method: string): string | null {
  if (method !== "cod" && method !== "cash_on_delivery") return null;
  if (normalizeMethod(order.channel) === "pos") return null;
  const amount = Number(order.codAdvance?.amount) || 0;
  const gateway = normalizeMethod(order.codAdvance?.gateway ?? undefined);
  // Recorded by staff, paid outside any gateway: it goes back by hand — unless
  // the rest was paid online, which its own gateway gives back first.
  if (gateway === "manual" && !order.codBalancePayment?.paidAt) return null;
  return amount > 0 && gateway ? gateway : null;
}

/**
 * One online payment of a cash-on-delivery order — its advance, or its rest
 * paid online — as a refund leg, given back up to `refundable`: what the
 * order's own books say that payment can still give back (its charge row,
 * lib/payments/payment-transactions.ts). The gateways that can say so are
 * asked too, and the smaller figure taken.
 */
function codPaymentLeg(
  gateway: string,
  ids: {
    stripePaymentIntentId?: string | null;
    paypalCaptureId?: string | null;
    paypalOrderId?: string | null;
    sslcommerzBankTranId?: string | null;
    bkashPaymentId?: string | null;
    bkashTrxId?: string | null;
    paymatePaymentId?: string | null;
    razorpayPaymentId?: string | null;
    paystackTransactionId?: string | null;
    pesapalConfirmationCode?: string | null;
  },
  refundable: number,
): PreorderRefundLeg | null {
  if ((gateway === "card" || gateway === "stripe") && ids.stripePaymentIntentId) {
    return { gateway: "stripe", intentId: ids.stripePaymentIntentId, refundable };
  }
  if (gateway === "paypal" && ids.paypalCaptureId) {
    return {
      gateway: "paypal",
      captureId: ids.paypalCaptureId,
      ...(ids.paypalOrderId ? { paypalOrderId: ids.paypalOrderId } : {}),
      refundable,
    };
  }
  if (gateway === "sslcommerz" && ids.sslcommerzBankTranId) {
    return { gateway: "sslcommerz", part: "cod", bankTranId: ids.sslcommerzBankTranId, refundable };
  }
  if (gateway === "bkash" && ids.bkashPaymentId && ids.bkashTrxId) {
    return { gateway: "bkash", part: "deposit", paymentId: ids.bkashPaymentId, trxId: ids.bkashTrxId, refundable };
  }
  if (gateway === "paymate" && ids.paymatePaymentId) {
    return { gateway: "paymate", part: "cod", paymentId: ids.paymatePaymentId, refundable };
  }
  if (gateway === "razorpay" && ids.razorpayPaymentId) {
    return { gateway: "razorpay", paymentId: ids.razorpayPaymentId, refundable };
  }
  if (gateway === "paystack" && ids.paystackTransactionId) {
    return { gateway: "paystack", transactionId: ids.paystackTransactionId, refundable };
  }
  if (gateway === "pesapal" && ids.pesapalConfirmationCode) {
    return { gateway: "pesapal", confirmationCode: ids.pesapalConfirmationCode, refundable };
  }
  return null;
}

/**
 * What the advance and the rest paid online can each still give back, by the
 * order's own books: each one's charge row less what was refunded on it. The
 * amounts paid stand in when the rows cannot be read.
 */
async function codOnlineRefundable(order: OrderRefundContext): Promise<{ advance: number; balance: number }> {
  const fallback = {
    advance: Math.max(0, Number(order.codAdvance?.amount) || 0),
    balance: Math.max(0, Number(order.codBalancePayment?.amount) || 0),
  };
  if (!order._id) return fallback;
  try {
    const { codChargeLegsRefundable } = await import("@/lib/payments/payment-transactions");
    const books = await codChargeLegsRefundable(order._id);
    return {
      advance: books.advance ?? fallback.advance,
      balance: books.balance ?? fallback.balance,
    };
  } catch (error) {
    console.error("Failed to read what a cash-on-delivery order's payments can give back:", error);
    return fallback;
  }
}

/** What a cash-on-delivery order's advance is refunded by, where the gateway is refunded per payment. */
function codAdvanceRefundLeg(order: OrderRefundContext, gateway: string): PreorderRefundLeg | null {
  if ((gateway === "card" || gateway === "stripe") && order.stripePaymentIntentId) {
    return { gateway: "stripe", intentId: order.stripePaymentIntentId };
  }
  if (gateway === "paypal" && order.paypalCaptureId) {
    return {
      gateway: "paypal",
      captureId: order.paypalCaptureId,
      ...(order.paypalOrderId ? { paypalOrderId: order.paypalOrderId } : {}),
    };
  }
  if (gateway === "sslcommerz" && order.sslcommerzBankTranId) {
    return { gateway: "sslcommerz", part: "deposit", bankTranId: order.sslcommerzBankTranId };
  }
  if (gateway === "bkash" && order.bkashPaymentId && order.bkashTrxId) {
    return { gateway: "bkash", part: "deposit", paymentId: order.bkashPaymentId, trxId: order.bkashTrxId };
  }
  if (gateway === "paymate" && order.paymatePaymentId) {
    return { gateway: "paymate", part: "deposit", paymentId: order.paymatePaymentId };
  }
  return null;
}

/**
 * Refund a cash-on-delivery order's advance through the gateway that took it.
 *
 * The gateway can give back the advance and nothing more: the rest of such an
 * order was cash at a door. A refund larger than the advance is refused with
 * the split spelled out — that much back through the gateway, the rest by
 * hand — the way a pre-order's offline balance is, rather than sending the
 * gateway a figure it never took.
 */
async function refundCodAdvance(
  params: Parameters<typeof sendRefundToGateway>[0],
  gateway: string,
): Promise<RefundGatewayResult> {
  const currency = String(params.order.currency || "").toUpperCase();
  const label = gatewayLabel(gateway);

  // The rest paid online too: its own gateway gives back first, then the
  // advance's, never more than the two took together — and each no more
  // than the books say it still holds.
  const balancePayment = params.order.codBalancePayment;
  if (params.codLeg === "balance" && !balancePayment?.paidAt) {
    throw new Error("The rest of this order was not paid online. Refund the advance, or the door's cash by hand.");
  }
  if (balancePayment?.paidAt) {
    const refundable = await codOnlineRefundable(params.order);
    const balanceGateway = normalizeMethod(balancePayment.gateway ?? undefined);
    const balanceLeg = codPaymentLeg(balanceGateway, balancePayment, refundable.balance);
    if (!balanceLeg) {
      throw new Error(
        `This order's rest was paid online through ${gatewayLabel(balanceGateway)}, but the payment's reference is missing. Refund it from the ${gatewayLabel(balanceGateway)} dashboard and record it here as refunded by hand.`,
      );
    }
    const balance = refundable.balance;
    const balanceLabel = gatewayLabel(balanceGateway);
    const advanceLeg =
      gateway === "manual" ? null : codPaymentLeg(gateway, params.order, refundable.advance);
    // One payment, as the admin chose it.
    if (params.codLeg === "advance" || params.codLeg === "balance") {
      const chosen = params.codLeg === "advance" ? advanceLeg : balanceLeg;
      const left = params.codLeg === "advance" ? refundable.advance : balance;
      const chosenLabel = params.codLeg === "advance" ? label : balanceLabel;
      if (!chosen) {
        throw new Error(
          `This order's advance was not paid through a gateway, so it cannot be sent back through one. Record it as refunded by hand.`,
        );
      }
      if (params.amount > left + 0.005) {
        throw new Error(
          `Only ${left.toFixed(2)} ${currency} is left of that payment on ${chosenLabel}. Refund up to that, or send the refund through both payments.`,
        );
      }
      return refundAcrossPreorderLegs({
        order: params.order,
        legs: [chosen],
        amount: params.amount,
        reason: params.reason,
        idempotencyKey: params.idempotencyKey,
        gatewayMetadata: params.gatewayMetadata,
        shortfallMessage: `Less than that is left of that payment on ${chosenLabel}.`,
        actor: params.actor,
      });
    }
    const online = balance + (advanceLeg ? refundable.advance : 0);
    if (params.amount > online + 0.005) {
      throw new Error(
        advanceLeg
          ? `Only ${online.toFixed(2)} ${currency} is left of what this order paid online. Refund up to that, and record the rest as refunded by hand.`
          : gateway === "manual"
            ? `Only ${balance.toFixed(2)} ${currency} is left of what this order paid online, through ${balanceLabel}. Refund up to that, and record the advance as refunded by hand — it was paid outside the checkout.`
            : `Refund up to ${balance.toFixed(2)} ${currency} through ${balanceLabel} first. What is left of the advance goes back through ${label} as a refund of its own.`,
      );
    }
    return refundAcrossPreorderLegs({
      order: params.order,
      // Never a leg with nothing left: the gateway is not asked about it.
      legs: (advanceLeg ? [balanceLeg, advanceLeg] : [balanceLeg]).filter(
        (leg) => (leg.refundable ?? 1) > 0,
      ),
      amount: params.amount,
      reason: params.reason,
      idempotencyKey: params.idempotencyKey,
      gatewayMetadata: params.gatewayMetadata,
      shortfallMessage: `Less than that is left of what this order paid online. Record the rest as refunded by hand.`,
      actor: params.actor,
    });
  }

  const advance = Math.max(0, Number(params.order.codAdvance?.amount) || 0);
  const exceeded = `Only ${advance.toFixed(2)} ${currency} of this cash-on-delivery order was paid online, as its advance through ${label}. Refund up to that through ${label}, and record the rest as refunded by hand — it was paid in cash at the door.`.replace(/\s+/g, " ");
  if (params.amount > advance + 0.005) throw new Error(exceeded);

  // Card and PayPal stay on their own proven branch below; only the gateways
  // refunded per payment take the leg path here.
  const leg = ["sslcommerz", "bkash", "paymate"].includes(gateway)
    ? codAdvanceRefundLeg(params.order, gateway)
    : null;
  if (leg) {
    return refundAcrossPreorderLegs({
      order: params.order,
      legs: [leg],
      amount: params.amount,
      reason: params.reason,
      idempotencyKey: params.idempotencyKey,
      gatewayMetadata: params.gatewayMetadata,
      shortfallMessage: `Less than that is left of this order's advance on ${label}. The rest of it was paid in cash at the door — record that part as refunded by hand.`,
    });
  }
  // Card, PayPal, Razorpay, Paystack, Pesapal: their own branch refunds the
  // one payment the advance was, and the gateway refuses more than it took.
  return sendRefundToGateway({
    ...params,
    order: { ...params.order, paymentMethod: gateway, codAdvance: null },
  });
}

const GATEWAY_LABELS: Record<string, string> = {
  card: "card",
  stripe: "card",
  paypal: "PayPal",
  razorpay: "Razorpay",
  paystack: "Paystack",
  pesapal: "Pesapal",
  sslcommerz: "SSLCommerz",
  bkash: "bKash",
  paymate: "PayMate",
};

function gatewayLabel(gateway: string): string {
  return GATEWAY_LABELS[gateway] || gateway;
}

function normalizeMethod(value?: string) {
  return String(value || "").toLowerCase();
}

/**
 * Process a refund through the appropriate payment gateway.
 *
 * Supported automatic refunds: Stripe (card), PayPal, Razorpay, Paystack,
 * Pesapal, SSLCommerz, bKash, PayMate.
 * Manual record-only paths: COD, manual, and POS channels — the caller is
 * expected to record a PaymentTransaction even when no gateway is called.
 *
 * Set `manual: true` to skip the gateway and treat the refund as already
 * settled out-of-band (e.g., refunded via a provider dashboard or in cash).
 *
 * A failure is marked when it is the gateway's own answer, so nothing was sent
 * (`refundNotSent`). `RefundOutcomeUnknownError` and `PartialRefundError` are
 * the two that are NOT: the first does not know, the second sent part of it.
 */
export async function refundOrderPayment(
  params: Parameters<typeof sendRefundToGateway>[0],
): Promise<RefundGatewayResult> {
  try {
    return await sendRefundToGateway(params);
  } catch (error) {
    if (
      !(error instanceof RefundOutcomeUnknownError) &&
      !(error instanceof PartialRefundError)
    ) {
      markRefundNotSent(error);
    }
    throw error;
  }
}

async function sendRefundToGateway(params: {
  order: OrderRefundContext;
  amount: number;
  reason?: string;
  manual?: boolean;
  /** Who is issuing the refund; recorded in the gateway's audit trail. */
  actor?: string;
  /**
   * Makes a repeat of THIS refund request return the refund already made
   * instead of a second one, where the gateway honours it (Stripe's
   * idempotency key, PayPal's request id). A caller that may run again after
   * a crash — the pre-order lifecycle worker — passes a stable one.
   */
  idempotencyKey?: string;
  /** Tags the gateway refund, so a resumed caller can find what it made. */
  gatewayMetadata?: Record<string, string>;
  /**
   * A cash-on-delivery order sold with an advance: give back the door's cash
   * by hand rather than sending the refund through the advance's gateway.
   */
  codCashLeg?: boolean;
  /**
   * Such an order whose rest was paid online too: send the refund through
   * that one payment's gateway only — the advance, or the rest — rather than
   * the rest first and then the advance.
   */
  codLeg?: "advance" | "balance";
}): Promise<RefundGatewayResult> {
  const { order, amount, reason, manual, actor } = params;

  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("Refund amount must be greater than 0");
  }

  const channel = normalizeMethod(order.channel);
  const method = normalizeMethod(order.paymentMethod);

  // A cash-on-delivery order sold with an advance: the advance sits on a
  // gateway and goes back through it. Checked before the gate below, which
  // would otherwise record the whole refund as cash paid back by hand.
  const advanceGateway = manual || params.codCashLeg ? null : codAdvanceRefundGateway(order, method);
  if (advanceGateway) {
    return refundCodAdvance(params, advanceGateway);
  }

  // Anything a gateway branch below cannot refund, or an explicit manual
  // flag, is recorded as paid back by hand: POS cash, COD, manual and bank
  // transfers, and the mobile-money methods (ioTec and Orange Money have no
  // refund API; MTN's needs the separate Disbursements product). A new
  // gateway branch here must add its method to GATEWAY_REFUND_METHODS, or
  // this gate returns first and the branch is never reached.
  //
  // The method test lives in `lib/refund-settlement.ts` so the return form can
  // ask the same question — "will this have to be paid by hand?" — without
  // importing every payment SDK to find out.
  if (manual || refundSettlesOutOfBand({
      paymentMethod: method,
      channel,
      stripePaymentIntentId: order.stripePaymentIntentId,
    })) {
    return { gatewayCalled: false, provider: manual ? "manual" : method || "manual" };
  }

  // A pre-order whose money sits on more than one gateway — a card deposit and
  // a PayPal balance, a PayPal deposit and a card one, or two PayPal captures —
  // cannot be refunded by any single branch below: each gives back only the
  // charge it knows, and the other half was simply unreachable.
  const legs = preorderRefundLegs(order, method);
  if (legs) {
    return refundAcrossPreorderLegs({
      order,
      legs,
      amount,
      reason,
      idempotencyKey: params.idempotencyKey,
      gatewayMetadata: params.gatewayMetadata,
    });
  }

  // Stripe card payments
  if (method === "card" || method === "stripe") {
    // A deposit-mode pre-order carries two charges: the deposit from checkout
    // and, once the shopper pays it, the balance. Refunding the order as a
    // whole is bigger than either one, so the intents are drained in turn —
    // deposit first, since it is the charge every such order has.
    //
    // Unless the balance never went through Stripe at all. An admin recording
    // money that arrived by hand stores `offline:<receipt>` in the same field,
    // and handing that to `paymentIntents.retrieve` does not degrade — Stripe
    // raises "no such payment_intent" and takes the DEPOSIT refund down with
    // it, so an order whose balance was recorded offline could not be refunded
    // at all, not even partially.
    const balanceRecordedOffline = isOfflineBalanceReference(
      order.preorderBalancePaymentIntentId,
    );
    const intentIds = [
      order.stripePaymentIntentId || order.paymentId,
      // A balance PayPal collected never reaches this branch — the legs path
      // above takes it — but only a Stripe intent may ever be handed to
      // Stripe, whatever else lands in the field in future.
      isStripeBalanceReference(order.preorderBalancePaymentIntentId)
        ? order.preorderBalancePaymentIntentId
        : undefined,
    ].filter(
      (id, index, all): id is string =>
        Boolean(id) && all.indexOf(id) === index,
    );
    if (intentIds.length === 0) {
      throw new Error(
        "Cannot refund via Stripe: order is missing a payment intent ID",
      );
    }
    const settings = await getSettings();
    const stripeSettings = settings.payment?.stripe;
    if (
      !stripeSettings?.enabled ||
      !isStripeSecretKeyConfigured(stripeSettings.secretKey)
    ) {
      throw new Error("Stripe is not configured for refunds");
    }
    // Use the same secret-key resolution as checkout so a merchant configured
    // via Settings UI (rather than env vars) can still issue refunds.
    const stripe = getStripeForSecretKey(stripeSettings.secretKey);
    const refundCurrency =
      order.currency || settings.general?.defaultCurrency || "USD";
    let remaining = toStripeAmount(amount, refundCurrency);

    // What each charge can still give back, asked BEFORE any money moves: a
    // shortfall discovered halfway through would leave the first refund issued
    // and the caller rolling the whole thing back as a failure.
    const headroom: Array<{ intentId: string; refundable: number }> = [];
    for (const intentId of intentIds) {
      const intent = await stripe.paymentIntents.retrieve(intentId, {
        expand: ["latest_charge"],
      });
      const charge = intent.latest_charge;
      const refundable =
        charge && typeof charge !== "string"
          ? Math.max(0, (charge.amount_captured ?? 0) - (charge.amount_refunded ?? 0))
          : Math.max(0, intent.amount_received ?? 0);
      if (refundable > 0) headroom.push({ intentId, refundable });
    }
    const available = headroom.reduce((sum, entry) => sum + entry.refundable, 0);
    if (available < remaining) {
      // Naming the offline balance matters here: the shortfall is not a bug to
      // retry but money that arrived as cash or a transfer, which has to go
      // back the same way. Without saying so, the admin reads a generic
      // "exceeds" error and has no idea a second payment is involved at all.
      throw new Error(
        balanceRecordedOffline
          ? "This pre-order's balance was recorded outside the gateway, so only the deposit can be refunded automatically — return the balance the way it arrived"
          : "Refund exceeds what is left on this order's card payments",
      );
    }

    const refundIds: string[] = [];
    const refundReports: NonNullable<RefundGatewayResult["refundReports"]> = [];
    let lastStatus: string | undefined;
    // What went back, in Stripe's units, for a part-failure to report.
    let refundedMinor = 0;
    // A little before now, for asking Stripe what this attempt already made.
    const attemptStartedAt = Math.floor(Date.now() / 1000) - 5;
    for (const entry of headroom) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, entry.refundable);
      if (take <= 0) continue;
      let refund: { id: string; status?: string | null };
      try {
        const body = {
          payment_intent: entry.intentId,
          amount: take,
          reason: "requested_by_customer" as const,
          metadata: refundMetadata(reason, params.gatewayMetadata),
        };
        refund = await (params.idempotencyKey
          ? stripe.refunds.create(body, {
              idempotencyKey: `${params.idempotencyKey}:${entry.intentId}:${take}`,
            })
          : stripe.refunds.create(body));
      } catch (err) {
        // The connection dropped, or Stripe's own server failed: the refund
        // may have been made before the answer was lost. Asked of Stripe
        // rather than assumed failed — rolled back as a failure, a refund
        // that had gone through was sent again by the admin's retry.
        const landed = refundOutcomeUnknown(err)
          ? await findLandedStripeRefund({
              stripe,
              intentId: entry.intentId,
              amount: take,
              since: attemptStartedAt,
              metadata: params.gatewayMetadata,
              exclude: refundIds,
            })
          : null;
        if (!landed) {
          if (refundIds.length === 0) throw unknownOutcomeError("Stripe", err);
          // The deposit went back and the balance did not. Said plainly, as
          // the multi-gateway path says it, so nobody refunds the first part
          // twice: the gateway's own notification records it.
          const message = err instanceof Error ? err.message : String(err);
          throw new PartialRefundError(
            `Part of this refund went through (${refundIds.join(", ")}) but the next part failed: ${message}. The part already refunded is recorded from the gateway's own notification — refund only the remainder again.`,
            {
              refundedAmount: fromStripeAmount(refundedMinor, refundCurrency),
              refundIds: [...refundIds],
              refundReports: [...refundReports],
              provider: "stripe",
              failure: message,
            },
          );
        }
        refund = landed;
      }
      const refused = refusedRefundStatus("Stripe", refund.status);
      if (refused) {
        if (refundIds.length === 0) assertRefundNotRefused("Stripe", refund.status);
        throw new PartialRefundError(
          `Part of this refund went through (${refundIds.join(", ")}) but the next part failed: ${refused}. The part already refunded is recorded from the gateway's own notification — refund only the remainder again.`,
          {
            refundedAmount: fromStripeAmount(refundedMinor, refundCurrency),
            refundIds: [...refundIds, refund.id],
            refundReports: [...refundReports, { id: refund.id, provider: "stripe", amount: fromStripeAmount(take, refundCurrency), status: String(refund.status || "failed") }],
            provider: "stripe",
            failure: refused,
          },
        );
      }
      refundIds.push(refund.id);
      refundReports.push({ id: refund.id, provider: "stripe", amount: fromStripeAmount(take, refundCurrency), status: String(refund.status || "pending") });
      lastStatus = refund.status || lastStatus;
      refundedMinor += take;
      remaining -= take;
    }

    return {
      gatewayCalled: true,
      provider: "stripe",
      externalRefundId: refundIds[0],
      externalRefundIds: refundIds,
      refundReports,
      status: lastStatus,
    };
  }

  // PayPal
  if (method === "paypal") {
    const captureId = order.paypalCaptureId;
    if (!captureId) {
      throw new Error(
        "Cannot refund via PayPal: order is missing a capture ID",
      );
    }
    const settings = await getSettings();
    const paypal = settings.payment?.paypal;
    if (!paypal?.enabled || !paypal.clientId || !paypal.clientSecret) {
      throw new Error("PayPal is not configured for refunds");
    }
    const result = await refundPayPalCapture({
      creds: {
        clientId: paypal.clientId,
        clientSecret: paypal.clientSecret,
        mode: ((paypal.mode as PayPalMode) || "sandbox") as PayPalMode,
      },
      captureId,
      amount,
      currency: order.currency,
      reason,
      requestId: params.idempotencyKey
        ? `${params.idempotencyKey}:${captureId}`
        : undefined,
    }).catch((err: unknown) => {
      throw unknownOutcomeError("PayPal", err);
    });
    assertRefundNotRefused("PayPal", result.status);
    return {
      gatewayCalled: true,
      provider: "paypal",
      externalRefundId: result.refundId,
      status: result.status,
    };
  }

  // Razorpay
  if (method === "razorpay") {
    const paymentId = order.razorpayPaymentId || order.paymentId;
    if (!paymentId) {
      throw new Error(
        "Cannot refund via Razorpay: order is missing a payment ID",
      );
    }
    const settings = await getSettings();
    const razorpay = settings.payment?.razorpay;
    if (
      !razorpay?.enabled ||
      !isRazorpayConfigured(razorpay.keyId, razorpay.keySecret)
    ) {
      throw new Error("Razorpay is not configured for refunds");
    }
    const creds = getRazorpayCredentials({
      keyId: razorpay.keyId,
      keySecret: razorpay.keySecret,
    });
    const result = await refundRazorpayPayment({
      creds,
      paymentId,
      amount,
      currency: order.currency,
      notes: reason ? { reason: reason.slice(0, 255) } : undefined,
    }).catch((err: unknown) => {
      throw unknownOutcomeError("Razorpay", err);
    });
    assertRefundNotRefused("Razorpay", result.status);
    return {
      gatewayCalled: true,
      provider: "razorpay",
      externalRefundId: result.id,
      status: result.status,
    };
  }

  // Paystack
  if (method === "paystack") {
    const reference = order.paystackTransactionId || order.paymentId;
    if (!reference) {
      throw new Error(
        "Cannot refund via Paystack: order is missing a transaction reference",
      );
    }
    const settings = await getSettings();
    const paystack = settings.payment?.paystack;
    if (
      !paystack?.enabled ||
      !isPaystackConfigured(paystack.secretKey)
    ) {
      throw new Error("Paystack is not configured for refunds");
    }
    const creds = getPaystackCredentials({
      secretKey: paystack.secretKey,
      publicKey: paystack.publicKey,
    });
    const result = await refundPaystackTransaction({
      creds,
      transaction: reference,
      amount,
      currency: order.currency,
      reason,
    }).catch((err: unknown) => {
      throw unknownOutcomeError("Paystack", err);
    });
    assertRefundNotRefused("Paystack", result.status);
    return {
      gatewayCalled: true,
      provider: "paystack",
      externalRefundId: String(result.id),
      status: result.status,
    };
  }

  if (method === "pesapal") {
    const confirmationCode = order.pesapalConfirmationCode;
    if (!confirmationCode) {
      throw new Error(
        "Cannot refund via Pesapal: order is missing a confirmation code",
      );
    }
    const settings = await getSettings();
    const resolved = resolvePesapalCredentials(settings.payment?.pesapal);
    if (!settings.payment?.pesapal?.enabled) {
      throw new Error("Pesapal is not configured for refunds");
    }
    const creds = getPesapalCredentials(resolved);
    const result = await refundPesapalTransaction({
      creds,
      confirmationCode,
      amount,
      // Shows up in Pesapal's refund audit trail, so name the actual actor.
      username: actor || "Store admin",
      remarks: reason || "Order refund",
    }).catch((err: unknown) => {
      throw unknownOutcomeError("Pesapal", err);
    });
    return {
      gatewayCalled: true,
      provider: "pesapal",
      externalRefundId: confirmationCode,
      status: String(result.status || "200"),
    };
  }

  if (method === "sslcommerz") {
    return refundSslcommerz({
      bankTranId: order.sslcommerzBankTranId || order.paymentId,
      amount,
      reason,
      idempotencyKey: params.idempotencyKey,
    });
  }

  if (method === "paymate") {
    return refundPaymate({
      paymentId: order.paymatePaymentId || order.paymentId,
      amount,
      reason,
      idempotencyKey: params.idempotencyKey,
    });
  }

  if (method === "bkash") {
    return refundBkash({
      paymentId: order.bkashPaymentId,
      trxId: order.bkashTrxId || order.paymentId,
      amount,
      reason,
    });
  }

  throw new Error(
    `Automatic refund is not supported for payment method "${method}". Pass manual: true to record an out-of-band refund.`,
  );
}

/**
 * One SSLCommerz refund, by the payment's `bank_tran_id`.
 *
 * The refund's own `refund_ref_id` is what the result carries — never the
 * charge's id, which `refundRowLegIds` drops as the charge itself — and what
 * the hourly sync reads the refund's status back by. `processing` is a refund
 * that is on its way, not one that arrived.
 *
 * A store whose refund API is off, or whose server's IP SSLCommerz has not
 * whitelisted (live refunds need both), is refused with `APIConnect`
 * INACTIVE or FAILED before anything is sent: that is said plainly, as a
 * refund nothing was sent for, with the way to do it by hand.
 */
async function refundSslcommerz(params: {
  bankTranId: string | undefined;
  amount: number;
  reason?: string;
  idempotencyKey?: string;
}): Promise<RefundGatewayResult> {
  if (!params.bankTranId) {
    throw new Error(
      "Cannot refund via SSLCommerz: order is missing the bank transaction id",
    );
  }
  const settings = await getSettings();
  if (!settings.payment?.sslcommerz?.enabled) {
    throw new Error("SSLCommerz is not configured for refunds");
  }
  const creds = getSslcommerzCredentials(
    resolveSslcommerzCredentials(settings.payment?.sslcommerz),
  );
  const result = await refundSslcommerzPayment({
    creds,
    bankTranId: params.bankTranId,
    refundTransId: buildSslcommerzRefundTransId(params.idempotencyKey),
    amount: params.amount,
    remarks: params.reason || "Order refund",
  }).catch((err: unknown) => {
    const apiConnect = sslcommerzApiConnectOf(err);
    if (apiConnect === "INACTIVE" || apiConnect === "FAILED") {
      throw new Error(
        `SSLCommerz did not accept the refund request (${apiConnect}): its refund API is not open to this server. Nothing was sent. Refund the shopper from the SSLCommerz merchant panel, then record it here as a manual refund — or ask SSLCommerz to whitelist this server's IP address.`,
      );
    }
    throw unknownOutcomeError("SSLCommerz", err);
  });
  assertRefundNotRefused("SSLCommerz", result.status);
  return {
    gatewayCalled: true,
    provider: "sslcommerz",
    externalRefundId: result.refund_ref_id || undefined,
    status: String(result.status || "processing").toLowerCase(),
  };
}

/**
 * One PayMate refund of the payment, by its `id`. A payment whose
 * `refund_type` is `full` gives back only its whole amount, so a part refund
 * of one is refused here, before PayMate is asked. The refund's own `id` is
 * what the `refund.succeeded` webhook and the hourly sync settle it by.
 */
async function refundPaymate(params: {
  paymentId: string | undefined;
  amount: number;
  reason?: string;
  idempotencyKey?: string;
}): Promise<RefundGatewayResult> {
  if (!params.paymentId) {
    throw new Error("Cannot refund via PayMate: order is missing the PayMate payment id");
  }
  const settings = await getSettings();
  if (!settings.payment?.paymate?.enabled) {
    throw new Error("PayMate is not configured for refunds");
  }
  const creds = getPaymateCredentials(
    resolvePaymateCredentials(settings.payment?.paymate),
  );
  const payment = await getPaymatePayment({ creds, paymentId: params.paymentId });
  if (!paymateRefundAllowed(payment, toPaymateMinor(params.amount))) {
    throw new Error(
      "PayMate only refunds this payment in full. Refund the whole amount, or give the part back another way.",
    );
  }
  const result = await refundPaymatePayment({
    creds,
    paymentId: params.paymentId,
    amount: params.amount,
    reason: params.reason || "Order refund",
    idempotencyKey: buildPaymateRefundKey(params.idempotencyKey),
  }).catch((err: unknown) => {
    throw unknownOutcomeError("PayMate", err);
  });
  assertRefundNotRefused("PayMate", result.status);
  return {
    gatewayCalled: true,
    provider: "paymate",
    externalRefundId: result.id || undefined,
    status: String(result.status || "pending").toLowerCase(),
  };
}

/**
 * A refund split across two charges whose first part went through and whose
 * next part did not.
 *
 * Carries what went, so a caller that can record it — a return, whose claim
 * it belongs on — does so, rather than handing the whole claim back and
 * leaving the part already paid refundable a second time.
 */
export class PartialRefundError extends Error {
  readonly refundedAmount: number;
  readonly refundIds: string[];
  readonly refundReports?: RefundGatewayResult["refundReports"];
  readonly provider: string;
  /** Why the next part failed, as the gateway said it. */
  readonly failure: string;

  constructor(
    message: string,
    details: {
      refundedAmount: number;
      refundIds: string[];
      refundReports?: RefundGatewayResult["refundReports"];
      provider: string;
      failure: string;
    },
  ) {
    super(message);
    this.name = "PartialRefundError";
    this.refundedAmount = details.refundedAmount;
    this.refundIds = details.refundIds;
    this.refundReports = details.refundReports;
    this.provider = details.provider;
    this.failure = details.failure;
  }
}

/** Statuses a gateway can answer a refund request with that mean it did not go. */
const REFUSED_REFUND_STATUSES = new Set(["failed", "canceled", "cancelled"]);

/**
 * The reason, when a gateway answered the refund request with a refund that
 * had already failed, or null when it did not.
 *
 * Stripe, PayPal, Razorpay and Paystack can each say so in the create
 * response itself. Recorded as money that went, such a refund stood until a
 * failure report arrived — and a report arriving before the row was written
 * found nothing to reverse, so the refund stood for good.
 */
function refusedRefundStatus(gateway: string, status: unknown): string | null {
  const value = String(status || "").trim().toLowerCase();
  return REFUSED_REFUND_STATUSES.has(value)
    ? `${gateway} refused the refund (${value})`
    : null;
}

function assertRefundNotRefused(gateway: string, status: unknown): void {
  const refused = refusedRefundStatus(gateway, status);
  if (refused) {
    throw new Error(
      `${refused}. Nothing was sent back — try again, or refund the shopper by hand.`,
    );
  }
}

/**
 * Whether an error leaves it unknown if the refund went through.
 *
 * A refusal — a declined refund, too little balance, a bad amount — is the
 * gateway's answer, and nothing moved. A dropped connection, a timeout or the
 * gateway's own server failing is not an answer at all: the refund may have
 * been made before the reply was lost.
 */
function refundOutcomeUnknown(err: unknown): boolean {
  const error = err as {
    type?: string;
    name?: string;
    code?: string;
    message?: string;
    cause?: { code?: string; name?: string };
  } | null;
  if (!error) return false;
  if (error.type === "StripeConnectionError" || error.type === "StripeAPIError") {
    return true;
  }
  if (error.name === "AbortError" || error.name === "TimeoutError") return true;
  // The gateway answered, but with its own server failing: a 5xx (or a
  // timeout it reports) says nothing about whether the refund was made first.
  const httpStatus =
    err instanceof GatewayApiError
      ? err.status
      : Number((err as { httpStatus?: unknown }).httpStatus);
  if (httpStatus >= 500 || httpStatus === 408) return true;
  const code = String(error.code || error.cause?.code || "");
  if (
    [
      "ECONNRESET",
      "ETIMEDOUT",
      "EPIPE",
      "UND_ERR_SOCKET",
      "UND_ERR_HEADERS_TIMEOUT",
      "UND_ERR_BODY_TIMEOUT",
    ].includes(code)
  ) {
    return true;
  }
  return error.name === "TypeError" && /fetch failed/i.test(String(error.message || ""));
}

/**
 * The error to hand back when nobody knows whether the money went.
 *
 * Read as a plain failure, the admin retried — and a refund that had gone
 * through was sent a second time. What happened is on the gateway: if the
 * refund was made, its report records it on the order by itself.
 */
function unknownOutcomeError(gateway: string, err: unknown): unknown {
  if (!refundOutcomeUnknown(err)) return err;
  return new RefundOutcomeUnknownError(gateway);
}

/**
 * Nobody knows whether this refund went through — the gateway's answer was
 * lost. Never to be read as a refusal: retried as one, a refund that had gone
 * through was sent a second time. Reconciled against the gateway (or its own
 * report) before anything is sent again.
 */
export class RefundOutcomeUnknownError extends Error {
  readonly gateway: string;

  constructor(gateway: string) {
    super(
      `${gateway} did not answer, so it is not known whether this refund went through. Check the ${gateway} dashboard before refunding again — a refund that went through appears on the order by itself.`,
    );
    this.name = "RefundOutcomeUnknownError";
    this.gateway = gateway;
  }
}

/** The refund's note plus a caller's tags, within Stripe's metadata limits. */
function refundMetadata(
  reason: string | undefined,
  extra: Record<string, string> | undefined,
): Record<string, string> | undefined {
  const metadata: Record<string, string> = {
    ...(reason ? { note: reason.slice(0, 500) } : {}),
    ...(extra || {}),
  };
  return Object.keys(metadata).length > 0 ? metadata : undefined;
}

/**
 * A refund Stripe made for this attempt although its answer never arrived:
 * on the same intent, for the same amount, since the attempt began.
 */
async function findLandedStripeRefund(params: {
  stripe: ReturnType<typeof getStripeForSecretKey>;
  intentId: string;
  /** Minor units, as the refund was asked for. */
  amount: number;
  since: number;
  metadata?: Record<string, string>;
  /** Refunds this attempt already counted. */
  exclude: string[];
}) {
  try {
    const recent = await params.stripe.refunds.list({
      payment_intent: params.intentId,
      created: { gte: params.since },
      limit: 20,
    });
    return (
      recent.data.find(
        (refund) =>
          refund.amount === params.amount &&
          (!params.metadata || Object.entries(params.metadata).every(([key, value]) => refund.metadata?.[key] === value)) &&
          !params.exclude.includes(refund.id) &&
          refund.status !== "failed" &&
          refund.status !== "canceled",
      ) ?? null
    );
  } catch {
    return null;
  }
}

/** One charge a pre-order's money sits on. */
type PreorderRefundLeg = (
  | { gateway: "stripe"; intentId: string }
  | { gateway: "paypal"; captureId: string; paypalOrderId?: string }
  // The deposit by its bank id; the balance by the tran_id its reference
  // names, whose bank id is read off the order when the refund runs.
  | { gateway: "sslcommerz"; part: "deposit"; bankTranId: string }
  | { gateway: "sslcommerz"; part: "balance"; tranId: string }
  // bKash names a refund by the payment and its transaction; a balance's
  // payment is read off the order when the refund runs.
  | { gateway: "bkash"; part: "deposit"; paymentId: string; trxId: string }
  | { gateway: "bkash"; part: "balance"; trxId: string }
  // PayMate names a refund by the payment. The deposit's is the order's own;
  // a balance's is read off the order its `paymate:<reference>` names.
  | { gateway: "paymate"; part: "deposit"; paymentId: string }
  | { gateway: "paymate"; part: "balance"; tranId: string }
  // A cash-on-delivery order's own payments, by their ids, given back up to
  // what its books say each holds (`refundable`): SSLCommerz and PayMate
  // cannot say, and an order's two payments on one of them share its refunds.
  | { gateway: "sslcommerz"; part: "cod"; bankTranId: string }
  | { gateway: "paymate"; part: "cod"; paymentId: string }
  | { gateway: "razorpay"; paymentId: string }
  | { gateway: "paystack"; transactionId: string }
  | { gateway: "pesapal"; confirmationCode: string }
) & {
  /**
   * The most this leg gives back, in major units, when its books say less
   * than the gateway can. Required where the gateway cannot say at all.
   */
  refundable?: number;
};

/**
 * The charges behind a pre-order whose money is not all on one gateway.
 *
 * Null for every order the existing branches already handle whole — which is
 * nearly all of them, including the card deposit with a card balance, whose
 * two Stripe intents the Stripe branch has always drained in turn. Only a
 * PayPal half, or a PayPal deposit with any balance, comes here; the rest are
 * deliberately left on paths that are already proven.
 *
 * Deposit first, then balance, and never the same capture twice: a pay-later
 * order paid with PayPal is stamped `paypal` with no `paypalCaptureId`, so its
 * one capture appears once, as the balance.
 */
function preorderRefundLegs(
  order: OrderRefundContext,
  method: string,
): PreorderRefundLeg[] | null {
  const balance = order.preorderBalancePaymentIntentId;
  const balanceOnPayPal = isPayPalBalanceReference(balance);
  const balanceOnSslcommerz = isSslcommerzBalanceReference(balance);
  const balanceOnBkash = isBkashBalanceReference(balance);
  const balanceOnPaymate = isPaymateBalanceReference(balance);
  const depositOnPayPal = method === "paypal";
  const depositOnSslcommerz = method === "sslcommerz";
  const depositOnBkash = method === "bkash";
  const depositOnPaymate = method === "paymate";
  if (
    !balanceOnPayPal &&
    !balanceOnSslcommerz &&
    !balanceOnBkash &&
    !balanceOnPaymate &&
    !((depositOnPayPal || depositOnSslcommerz || depositOnBkash || depositOnPaymate) && balance)
  ) {
    return null;
  }

  const legs: PreorderRefundLeg[] = [];
  if (method === "card" || method === "stripe") {
    const intentId = order.stripePaymentIntentId || order.paymentId;
    if (intentId) legs.push({ gateway: "stripe", intentId });
  } else if (depositOnPayPal && order.paypalCaptureId) {
    legs.push({
      gateway: "paypal",
      captureId: order.paypalCaptureId,
      paypalOrderId: order.paypalOrderId,
    });
  } else if (depositOnSslcommerz && order.sslcommerzBankTranId) {
    // Only the deposit's own id: a pay-later order SSLCommerz collected is
    // stamped `sslcommerz` with its one payment as `paymentId`, and that
    // payment is the balance below, never a deposit as well.
    legs.push({
      gateway: "sslcommerz",
      part: "deposit",
      bankTranId: order.sslcommerzBankTranId,
    });
  } else if (depositOnBkash && order.bkashPaymentId && order.bkashTrxId) {
    // Only the deposit's own ids, for the SSLCommerz reason above: a pay-later
    // order bKash collected carries its one payment as the balance.
    legs.push({
      gateway: "bkash",
      part: "deposit",
      paymentId: order.bkashPaymentId,
      trxId: order.bkashTrxId,
    });
  } else if (depositOnPaymate && order.paymatePaymentId) {
    // Only the deposit's own id, for the SSLCommerz reason above: a pay-later
    // order PayMate collected carries its one payment as `paymentId` and the
    // balance below, never `paymatePaymentId`.
    legs.push({ gateway: "paymate", part: "deposit", paymentId: order.paymatePaymentId });
  }

  const balancePaymateTranId = paymateTranIdFromBalanceReference(balance);
  if (balancePaymateTranId) {
    legs.push({ gateway: "paymate", part: "balance", tranId: balancePaymateTranId });
    return legs;
  }

  const balanceTrxId = bkashTrxIdFromBalanceReference(balance);
  if (balanceTrxId) {
    if (!legs.some((leg) => leg.gateway === "bkash" && leg.trxId === balanceTrxId)) {
      legs.push({ gateway: "bkash", part: "balance", trxId: balanceTrxId });
    }
    return legs;
  }

  const balanceTranId = sslcommerzTranIdFromBalanceReference(balance);
  if (balanceTranId) {
    legs.push({ gateway: "sslcommerz", part: "balance", tranId: balanceTranId });
    return legs;
  }

  const balanceCaptureId = payPalCaptureIdFromBalanceReference(balance);
  if (
    balanceCaptureId &&
    !legs.some((leg) => leg.gateway === "paypal" && leg.captureId === balanceCaptureId)
  ) {
    legs.push({
      gateway: "paypal",
      captureId: balanceCaptureId,
      paypalOrderId: order.preorderBalancePaypalOrderId,
    });
  } else if (
    isStripeBalanceReference(balance) &&
    !legs.some((leg) => leg.gateway === "stripe" && leg.intentId === balance)
  ) {
    legs.push({ gateway: "stripe", intentId: balance });
  }
  // An offline balance adds no leg: it never went through a gateway, so it
  // cannot come back through one. The headroom check below names it.
  return legs;
}

/**
 * One bKash refund (v2), by the payment's `paymentID` and `trxID`.
 *
 * The refund's own `refundTrxId` is what the result carries, never the
 * charge's. When bKash's answer is lost the refund status is asked before
 * anyone is told "unknown": a refund of this amount that bKash completed
 * after this call began is this refund. bKash refuses the same refund twice
 * within ten minutes on its own.
 */
async function refundBkash(params: {
  paymentId: string | undefined;
  trxId: string | undefined;
  amount: number;
  reason?: string;
}): Promise<RefundGatewayResult> {
  const { paymentId, trxId } = params;
  if (!paymentId || !trxId) {
    throw new Error(
      "Cannot refund via bKash: order is missing the bKash payment or transaction id",
    );
  }
  const settings = await getSettings();
  if (!settings.payment?.bkash?.enabled) {
    throw new Error("bKash is not configured for refunds");
  }
  const creds = getBkashCredentials(resolveBkashCredentials(settings.payment?.bkash));
  const { withBkashToken } = await import("@/lib/payments/bkash-token");
  const startedAt = Date.now();

  let refund: BkashRefund;
  try {
    refund = await withBkashToken(creds, (token) =>
      refundBkashPayment({
        creds,
        token,
        paymentId,
        trxId,
        amount: params.amount,
        sku: "refund",
        reason: params.reason || "Order refund",
      }),
    );
  } catch (err) {
    const found = await findBkashRefundMadeSince({
      creds,
      withBkashToken,
      paymentId,
      trxId,
      amount: params.amount,
      since: startedAt,
    }).catch(() => null);
    if (!found) throw unknownOutcomeError("bKash", err);
    refund = found;
  }
  const status = String(refund.refundTransactionStatus || "").toLowerCase();
  assertRefundNotRefused("bKash", status);
  return {
    gatewayCalled: true,
    provider: "bkash",
    externalRefundId: refund.refundTrxId || undefined,
    status: status || "pending",
  };
}

/** A refund of `amount` on this payment that bKash completed after `since`. */
async function findBkashRefundMadeSince(params: {
  creds: BkashCredentials;
  withBkashToken: typeof import("@/lib/payments/bkash-token").withBkashToken;
  paymentId: string;
  trxId: string;
  amount: number;
  since: number;
}): Promise<BkashRefund | null> {
  const refunds = await params.withBkashToken(params.creds, (token) =>
    queryBkashRefunds({
      creds: params.creds,
      token,
      paymentId: params.paymentId,
      trxId: params.trxId,
    }),
  );
  const wanted = Math.round(params.amount * 100);
  return (
    refunds.find((refund) => {
      const completed = refund.completedTime ? Date.parse(refund.completedTime) : NaN;
      return (
        Math.round(Number(refund.refundAmount) * 100) === wanted &&
        Number.isFinite(completed) &&
        // A minute of slack for the two clocks.
        completed >= params.since - 60_000
      );
    }) ?? null
  );
}

/**
 * What each bKash leg of a pre-order can still give back — asked of bKash:
 * what the payment collected (Query) less the refunds on it already completed
 * (refund status) — and the ids it is refunded by. A balance's payment is
 * read off the order its `bkash:<trxID>` reference names.
 */
async function bkashRefundLegs(
  legs: PreorderRefundLeg[],
  creds: BkashCredentials,
): Promise<Map<PreorderRefundLeg, { paymentId: string; trxId: string; refundable: number }>> {
  const result = new Map<PreorderRefundLeg, { paymentId: string; trxId: string; refundable: number }>();
  const { withBkashToken } = await import("@/lib/payments/bkash-token");
  for (const leg of legs) {
    if (leg.gateway !== "bkash") continue;
    let paymentId = leg.part === "deposit" ? leg.paymentId : "";
    if (leg.part === "balance") {
      const { Order } = await import("@/models");
      const order = await Order.findOne({
        preorderBalancePaymentIntentId: `bkash:${leg.trxId}`,
      })
        .select("preorderBalanceBkashPaymentId")
        .lean<{ preorderBalanceBkashPaymentId?: string } | null>();
      paymentId = order?.preorderBalanceBkashPaymentId || "";
    }
    if (!paymentId) continue;
    const [payment, refunds] = await withBkashToken(creds, (token) =>
      Promise.all([
        queryBkashPayment({ creds, token, paymentID: paymentId }),
        // A payment with no refunds yet may be answered with a refusal code
        // rather than an empty list.
        queryBkashRefunds({ creds, token, paymentId, trxId: leg.trxId }).catch(
          (error: unknown) =>
            error instanceof BkashApiError && error.code ? [] : Promise.reject(error),
        ),
      ]),
    );
    const collected = Math.max(0, Number(payment.amount) || 0);
    const refunded = refunds
      .filter((refund) => String(refund.refundTransactionStatus || "").toLowerCase() === "completed")
      .reduce((sum, refund) => sum + (Number(refund.refundAmount) || 0), 0);
    result.set(leg, {
      paymentId,
      trxId: leg.trxId,
      refundable: Math.max(0, Math.round((collected - refunded) * 100) / 100),
    });
  }
  return result;
}

/**
 * What each SSLCommerz leg of a pre-order can still give back, and the bank
 * id it is refunded by.
 *
 * SSLCommerz cannot say what is left on a payment, so this is the books: what
 * the leg collected (the deposit taken at checkout, the balance recorded),
 * less the SSLCommerz refunds already on the order — taken deposit first, the
 * order every refund here drains the legs in. A refund recorded under another
 * gateway's name that also reached SSLCommerz is missed, and SSLCommerz then
 * refuses the excess itself; nothing goes back twice either way.
 */
async function sslcommerzRefundLegs(
  legs: PreorderRefundLeg[],
): Promise<Map<PreorderRefundLeg, { bankTranId: string; refundable: number }>> {
  const result = new Map<PreorderRefundLeg, { bankTranId: string; refundable: number }>();
  const deposit = legs.find(
    (leg): leg is Extract<PreorderRefundLeg, { gateway: "sslcommerz"; part: "deposit" }> =>
      leg.gateway === "sslcommerz" && leg.part === "deposit",
  );
  const balance = legs.find(
    (leg): leg is Extract<PreorderRefundLeg, { gateway: "sslcommerz"; part: "balance" }> =>
      leg.gateway === "sslcommerz" && leg.part === "balance",
  );
  const { Order, PaymentTransaction } = await import("@/models");
  const order = await Order.findOne({
    $or: [
      ...(deposit ? [{ sslcommerzBankTranId: deposit.bankTranId }] : []),
      ...(balance ? [byGatewayRef("preorderBalanceSslcommerzTranId", balance.tranId)] : []),
    ],
  })
    .select(
      "_id total preorderOutstandingAmount storeCredit preorderBalancePaidAmount preorderBalanceSslcommerzBankTranId paymentMethod codAdvance codBalanceAmount",
    )
    .lean<{
      _id: unknown;
      total?: number;
      preorderOutstandingAmount?: number;
      storeCredit?: { applied?: number | null; state?: string | null } | null;
      preorderBalancePaidAmount?: number | null;
      preorderBalanceSslcommerzBankTranId?: string;
    } | null>();
  if (!order) return result;

  const [refunded] = await PaymentTransaction.aggregate([
    {
      $match: {
        orderId: order._id,
        type: "refund",
        status: "succeeded",
        provider: "sslcommerz",
      },
    },
    { $group: { _id: null, total: { $sum: "$grossAmount" } } },
  ]);
  let alreadyBack = Math.max(0, Number(refunded?.total || 0));

  const { amountDueNow } = await import("@/lib/payments/finalize-order");
  if (deposit) {
    const collected = amountDueNow(order as Parameters<typeof amountDueNow>[0]);
    const used = Math.min(collected, alreadyBack);
    alreadyBack -= used;
    result.set(deposit, {
      bankTranId: deposit.bankTranId,
      refundable: Math.max(0, collected - used),
    });
  }
  if (balance && order.preorderBalanceSslcommerzBankTranId) {
    const collected = Math.max(0, Number(order.preorderBalancePaidAmount || 0));
    result.set(balance, {
      bankTranId: order.preorderBalanceSslcommerzBankTranId,
      refundable: Math.max(0, collected - Math.min(collected, alreadyBack)),
    });
  }
  return result;
}

/**
 * What each PayMate leg of a pre-order can still give back, the payment it is
 * refunded by, and whether PayMate takes a part of it back at all.
 *
 * The books, as for SSLCommerz: what the leg collected (the deposit taken at
 * checkout, the balance recorded) less the PayMate refunds already on the
 * order, deposit first. The payment's own `refund_type` is read from PayMate:
 * a `full` one gives back only its whole amount.
 */
async function paymateRefundLegs(
  legs: PreorderRefundLeg[],
  creds: PaymateCredentials,
): Promise<
  Map<PreorderRefundLeg, { paymentId: string; refundable: number; fullOnlyMinor?: number }>
> {
  const result = new Map<
    PreorderRefundLeg,
    { paymentId: string; refundable: number; fullOnlyMinor?: number }
  >();
  const deposit = legs.find(
    (leg): leg is Extract<PreorderRefundLeg, { gateway: "paymate"; part: "deposit" }> =>
      leg.gateway === "paymate" && leg.part === "deposit",
  );
  const balance = legs.find(
    (leg): leg is Extract<PreorderRefundLeg, { gateway: "paymate"; part: "balance" }> =>
      leg.gateway === "paymate" && leg.part === "balance",
  );
  const { Order, PaymentTransaction } = await import("@/models");
  const order = await Order.findOne({
    $or: [
      ...(deposit ? [{ paymatePaymentId: deposit.paymentId }] : []),
      ...(balance
        ? [{ gatewayRefs: gatewayRef("preorderBalancePaymateTranId", balance.tranId) }]
        : []),
    ],
  })
    .select(
      "_id total preorderOutstandingAmount storeCredit preorderBalancePaidAmount preorderBalancePaymatePaymentId paymentMethod codAdvance codBalanceAmount",
    )
    .lean<{
      _id: unknown;
      total?: number;
      preorderOutstandingAmount?: number;
      storeCredit?: { applied?: number | null; state?: string | null } | null;
      preorderBalancePaidAmount?: number | null;
      preorderBalancePaymatePaymentId?: string;
    } | null>();
  if (!order) return result;

  const [refunded] = await PaymentTransaction.aggregate([
    {
      $match: {
        orderId: order._id,
        type: "refund",
        status: "succeeded",
        provider: "paymate",
      },
    },
    { $group: { _id: null, total: { $sum: "$grossAmount" } } },
  ]);
  let alreadyBack = Math.max(0, Number(refunded?.total || 0));

  const fullOnly = async (paymentId: string) => {
    const payment = await getPaymatePayment({ creds, paymentId });
    return String(payment.refund_type || "").toLowerCase() === "full"
      ? Number(payment.amount_minor) || 0
      : undefined;
  };

  const { amountDueNow } = await import("@/lib/payments/finalize-order");
  if (deposit) {
    const collected = amountDueNow(order as Parameters<typeof amountDueNow>[0]);
    const used = Math.min(collected, alreadyBack);
    alreadyBack -= used;
    result.set(deposit, {
      paymentId: deposit.paymentId,
      refundable: Math.max(0, collected - used),
      fullOnlyMinor: await fullOnly(deposit.paymentId),
    });
  }
  if (balance && order.preorderBalancePaymatePaymentId) {
    const collected = Math.max(0, Number(order.preorderBalancePaidAmount || 0));
    result.set(balance, {
      paymentId: order.preorderBalancePaymatePaymentId,
      refundable: Math.max(0, collected - Math.min(collected, alreadyBack)),
      fullOnlyMinor: await fullOnly(order.preorderBalancePaymatePaymentId),
    });
  }
  return result;
}

/**
 * Refund across every charge a pre-order's money sits on.
 *
 * Each leg is asked what it can still give back BEFORE any money moves —
 * Stripe from the charge, PayPal from its order — for the reason the Stripe
 * branch gives: a shortfall found halfway would leave the first refund issued
 * and the caller rolling the whole thing back as a failure. Asked of the
 * gateways rather than our books, so a refund issued from either dashboard is
 * never offered a second time.
 *
 * What pre-checking cannot rule out is a gateway failing mid-way for its own
 * reasons. Then the part already refunded is real, the caller records nothing,
 * and the gateway's refund webhook — which finds both halves now — records it.
 * The error says so, so nobody retries the part that already went back.
 */
async function refundAcrossPreorderLegs(params: {
  order: OrderRefundContext;
  legs: PreorderRefundLeg[];
  amount: number;
  reason?: string;
  idempotencyKey?: string;
  gatewayMetadata?: Record<string, string>;
  /** What to say when the legs together hold less than the refund; a generic sentence otherwise. */
  shortfallMessage?: string;
  /** Who is issuing the refund; named in Pesapal's refund audit trail. */
  actor?: string;
}): Promise<RefundGatewayResult> {
  const { order, legs, amount, reason } = params;
  const settings = await getSettings();
  const currency = String(
    order.currency || settings.general?.defaultCurrency || "USD",
  ).toUpperCase();

  const needsStripe = legs.some((leg) => leg.gateway === "stripe");
  const needsPayPal = legs.some((leg) => leg.gateway === "paypal");
  const needsSslcommerz = legs.some((leg) => leg.gateway === "sslcommerz");
  const needsBkash = legs.some((leg) => leg.gateway === "bkash");
  const needsPaymate = legs.some((leg) => leg.gateway === "paymate");
  const needsRazorpay = legs.some((leg) => leg.gateway === "razorpay");
  const needsPaystack = legs.some((leg) => leg.gateway === "paystack");
  const needsPesapal = legs.some((leg) => leg.gateway === "pesapal");
  // The legs whose figures come from the order's pre-order references; a
  // cash-on-delivery order's carry their own.
  const hasPart = (gateway: string, part: "deposit" | "balance") =>
    legs.some((leg) => leg.gateway === gateway && "part" in leg && leg.part === part);

  const stripeSettings = settings.payment?.stripe;
  if (
    needsStripe &&
    (!stripeSettings?.enabled || !isStripeSecretKeyConfigured(stripeSettings.secretKey))
  ) {
    throw new Error("Stripe is not configured for refunds");
  }
  const stripe = needsStripe ? getStripeForSecretKey(stripeSettings?.secretKey) : null;

  const paypal = settings.payment?.paypal;
  if (needsPayPal && (!paypal?.enabled || !paypal.clientId || !paypal.clientSecret)) {
    throw new Error("PayPal is not configured for refunds");
  }
  const paypalCreds: PayPalCredentials | null = needsPayPal
    ? {
        clientId: String(paypal?.clientId),
        clientSecret: String(paypal?.clientSecret),
        mode: ((paypal?.mode as PayPalMode) || "sandbox") as PayPalMode,
      }
    : null;

  const sslcommerz = settings.payment?.sslcommerz;
  if (needsSslcommerz && !sslcommerz?.enabled) {
    throw new Error("SSLCommerz is not configured for refunds");
  }
  const sslcommerzCreds = needsSslcommerz
    ? getSslcommerzCredentials(resolveSslcommerzCredentials(sslcommerz))
    : null;
  const sslcommerzLegs =
    hasPart("sslcommerz", "deposit") || hasPart("sslcommerz", "balance")
    ? await sslcommerzRefundLegs(legs)
    : new Map<PreorderRefundLeg, { bankTranId: string; refundable: number }>();

  const bkash = settings.payment?.bkash;
  if (needsBkash && !bkash?.enabled) {
    throw new Error("bKash is not configured for refunds");
  }
  const bkashCreds = needsBkash
    ? getBkashCredentials(resolveBkashCredentials(bkash))
    : null;
  const bkashLegs = bkashCreds
    ? await bkashRefundLegs(legs, bkashCreds)
    : new Map<PreorderRefundLeg, { paymentId: string; trxId: string; refundable: number }>();

  const paymate = settings.payment?.paymate;
  if (needsPaymate && !paymate?.enabled) {
    throw new Error("PayMate is not configured for refunds");
  }
  const paymateCreds = needsPaymate
    ? getPaymateCredentials(resolvePaymateCredentials(paymate))
    : null;
  const paymateLegs =
    paymateCreds && (hasPart("paymate", "deposit") || hasPart("paymate", "balance"))
    ? await paymateRefundLegs(legs, paymateCreds)
    : new Map<PreorderRefundLeg, { paymentId: string; refundable: number; fullOnlyMinor?: number }>();

  // A cash-on-delivery order's PayMate payment may be refundable only whole.
  const codPaymateFullOnly = new Map<PreorderRefundLeg, number | undefined>();
  if (paymateCreds) {
    for (const leg of legs) {
      if (leg.gateway !== "paymate" || leg.part !== "cod") continue;
      const payment = await getPaymatePayment({ creds: paymateCreds, paymentId: leg.paymentId });
      codPaymateFullOnly.set(
        leg,
        String(payment.refund_type || "").toLowerCase() === "full"
          ? Number(payment.amount_minor) || 0
          : undefined,
      );
    }
  }

  const razorpay = settings.payment?.razorpay;
  if (needsRazorpay && (!razorpay?.enabled || !isRazorpayConfigured(razorpay.keyId, razorpay.keySecret))) {
    throw new Error("Razorpay is not configured for refunds");
  }
  const razorpayCreds = needsRazorpay
    ? getRazorpayCredentials({ keyId: razorpay?.keyId, keySecret: razorpay?.keySecret })
    : null;

  const paystack = settings.payment?.paystack;
  if (needsPaystack && (!paystack?.enabled || !isPaystackConfigured(paystack.secretKey))) {
    throw new Error("Paystack is not configured for refunds");
  }
  const paystackCreds = needsPaystack
    ? getPaystackCredentials({ secretKey: paystack?.secretKey, publicKey: paystack?.publicKey })
    : null;

  if (needsPesapal && !settings.payment?.pesapal?.enabled) {
    throw new Error("Pesapal is not configured for refunds");
  }
  const pesapalCreds = needsPesapal
    ? getPesapalCredentials(resolvePesapalCredentials(settings.payment?.pesapal))
    : null;

  // Hundredths throughout: PayPal quotes to two places, and whole-unit
  // currencies carry through the same arithmetic unchanged.
  const toHundredths = (value: number) => Math.round(value * 100);

  const headroom: Array<{ leg: PreorderRefundLeg; refundable: number }> = [];
  for (const leg of legs) {
    if (leg.gateway === "stripe" && stripe) {
      const intent = await stripe.paymentIntents.retrieve(leg.intentId, {
        expand: ["latest_charge"],
      });
      const charge = intent.latest_charge;
      const minor =
        charge && typeof charge !== "string"
          ? Math.max(0, (charge.amount_captured ?? 0) - (charge.amount_refunded ?? 0))
          : Math.max(0, intent.amount_received ?? 0);
      headroom.push({ leg, refundable: toHundredths(fromStripeAmount(minor, currency)) });
    } else if (leg.gateway === "paypal" && paypalCreds) {
      if (!leg.paypalOrderId) {
        // Without the order PayPal cannot say what is left, and a guessed
        // figure is how money gets refunded twice.
        throw new Error(
          "Cannot refund via PayPal: this order is missing the PayPal order its payment was made on",
        );
      }
      const { refundable } = await getPayPalOrderRefundable({
        creds: paypalCreds,
        orderId: leg.paypalOrderId,
      });
      headroom.push({ leg, refundable: toHundredths(refundable) });
    } else if (leg.gateway === "razorpay" && razorpayCreds) {
      const { fetchRazorpayPayment, fromRazorpayAmountSubunits } = await import("@/lib/payments/razorpay");
      const payment = await fetchRazorpayPayment({ creds: razorpayCreds, paymentId: leg.paymentId });
      const minor = Math.max(0, Number(payment.amount || 0) - Number(payment.amount_refunded || 0));
      headroom.push({
        leg,
        refundable: toHundredths(fromRazorpayAmountSubunits(minor, String(payment.currency || currency))),
      });
    } else if (
      leg.gateway === "paystack" ||
      leg.gateway === "pesapal" ||
      ((leg.gateway === "sslcommerz" || leg.gateway === "paymate") && leg.part === "cod")
    ) {
      // Neither gateway says what is left on a payment: the books do.
      headroom.push({ leg, refundable: toHundredths(Math.max(0, leg.refundable ?? 0)) });
    } else if (leg.gateway === "sslcommerz") {
      const reading = sslcommerzLegs.get(leg);
      if (!reading) {
        throw new Error(
          "Cannot refund via SSLCommerz: this order is missing the bank transaction its payment was made on",
        );
      }
      headroom.push({ leg, refundable: toHundredths(reading.refundable) });
    } else if (leg.gateway === "bkash") {
      const reading = bkashLegs.get(leg);
      if (!reading) {
        throw new Error(
          "Cannot refund via bKash: this order is missing the bKash payment it was made on",
        );
      }
      headroom.push({ leg, refundable: toHundredths(reading.refundable) });
    } else if (leg.gateway === "paymate") {
      const reading = paymateLegs.get(leg);
      if (!reading) {
        throw new Error(
          "Cannot refund via PayMate: this order is missing the PayMate payment it was made on",
        );
      }
      headroom.push({ leg, refundable: toHundredths(reading.refundable) });
    }
  }
  // Never more than the books say a leg holds, whatever its gateway says.
  for (const entry of headroom) {
    if (entry.leg.refundable !== undefined) {
      entry.refundable = Math.min(entry.refundable, toHundredths(Math.max(0, entry.leg.refundable)));
    }
  }

  let remaining = toHundredths(amount);
  const available = headroom.reduce((sum, entry) => sum + entry.refundable, 0);
  if (available < remaining) {
    throw new Error(
      isOfflineBalanceReference(order.preorderBalancePaymentIntentId)
        ? "This pre-order's balance was recorded outside the gateway, so only the deposit can be refunded automatically — return the balance the way it arrived"
        : params.shortfallMessage || "Refund exceeds what is left on this order's payments",
    );
  }

  // A PayMate payment marked full-refund-only takes nothing but its whole
  // amount back, so the share each leg would give is checked before any
  // money moves — a refusal halfway would leave the first leg refunded.
  {
    let planned = remaining;
    for (const entry of headroom) {
      if (planned <= 0) break;
      const take = Math.min(planned, entry.refundable);
      if (take <= 0) continue;
      const fullOnlyMinor =
        entry.leg.gateway !== "paymate"
          ? undefined
          : entry.leg.part === "cod"
            ? codPaymateFullOnly.get(entry.leg)
            : paymateLegs.get(entry.leg)?.fullOnlyMinor;
      if (fullOnlyMinor !== undefined && take !== fullOnlyMinor) {
        throw new Error(
          "PayMate only refunds one of this pre-order's payments in full. Refund its whole amount, or give the part back another way.",
        );
      }
      planned -= take;
    }
  }

  const refundIds: string[] = [];
  const refundReports: NonNullable<RefundGatewayResult["refundReports"]> = [];
  const providers: string[] = [];
  let lastStatus: string | undefined;
  let refundedHundredths = 0;
  for (const entry of headroom) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, entry.refundable);
    if (take <= 0) continue;
    try {
      if (entry.leg.gateway === "stripe" && stripe) {
        const minor = toStripeAmount(take / 100, currency);
        const body = {
          payment_intent: entry.leg.intentId,
          amount: minor,
          reason: "requested_by_customer" as const,
          metadata: refundMetadata(reason, params.gatewayMetadata),
        };
        const refund = await (params.idempotencyKey
          ? stripe.refunds.create(body, {
              idempotencyKey: `${params.idempotencyKey}:${entry.leg.intentId}:${minor}`,
            })
          : stripe.refunds.create(body));
        assertRefundNotRefused("Stripe", refund.status);
        refundIds.push(refund.id);
        refundReports.push({ id: refund.id, provider: "stripe", amount: take / 100, status: String(refund.status || "pending") });
        providers.push("stripe");
        lastStatus = refund.status || lastStatus;
      } else if (entry.leg.gateway === "paypal" && paypalCreds) {
        const result = await refundPayPalCapture({
          creds: paypalCreds,
          captureId: entry.leg.captureId,
          amount: take / 100,
          currency,
          reason,
          requestId: params.idempotencyKey
            ? `${params.idempotencyKey}:${entry.leg.captureId}`
            : undefined,
        });
        assertRefundNotRefused("PayPal", result.status);
        if (result.refundId) {
          refundIds.push(result.refundId);
          refundReports.push({ id: result.refundId, provider: "paypal", amount: take / 100, status: String(result.status || "PENDING") });
        }
        providers.push("paypal");
        lastStatus = result.status || lastStatus;
      } else if (entry.leg.gateway === "razorpay" && razorpayCreds) {
        const result = await refundRazorpayPayment({
          creds: razorpayCreds,
          paymentId: entry.leg.paymentId,
          amount: take / 100,
          currency,
          notes: reason ? { reason: reason.slice(0, 255) } : undefined,
        });
        assertRefundNotRefused("Razorpay", result.status);
        refundIds.push(result.id);
        refundReports.push({ id: result.id, provider: "razorpay", amount: take / 100, status: String(result.status || "pending") });
        providers.push("razorpay");
        lastStatus = result.status || lastStatus;
      } else if (entry.leg.gateway === "paystack" && paystackCreds) {
        const result = await refundPaystackTransaction({
          creds: paystackCreds,
          transaction: entry.leg.transactionId,
          amount: take / 100,
          currency,
          reason,
        });
        assertRefundNotRefused("Paystack", result.status);
        refundIds.push(String(result.id));
        refundReports.push({ id: String(result.id), provider: "paystack", amount: take / 100, status: String(result.status || "pending") });
        providers.push("paystack");
        lastStatus = result.status || lastStatus;
      } else if (entry.leg.gateway === "pesapal" && pesapalCreds) {
        const result = await refundPesapalTransaction({
          creds: pesapalCreds,
          confirmationCode: entry.leg.confirmationCode,
          amount: take / 100,
          username: params.actor || "Store admin",
          remarks: reason || "Order refund",
        });
        // Pesapal refunds by approval: the request is the refund's only id.
        refundIds.push(entry.leg.confirmationCode);
        refundReports.push({ id: entry.leg.confirmationCode, provider: "pesapal", amount: take / 100, status: String(result.status || "200") });
        providers.push("pesapal");
        lastStatus = String(result.status || "200");
      } else if (entry.leg.gateway === "sslcommerz" && sslcommerzCreds) {
        const bankTranId =
          entry.leg.part === "cod"
            ? entry.leg.bankTranId
            : sslcommerzLegs.get(entry.leg)?.bankTranId || "";
        const result = await refundSslcommerzPayment({
          creds: sslcommerzCreds,
          bankTranId,
          refundTransId: buildSslcommerzRefundTransId(
            params.idempotencyKey
              ? `${params.idempotencyKey}:${bankTranId}`
              : undefined,
          ),
          amount: take / 100,
          remarks: reason || "Order refund",
        });
        assertRefundNotRefused("SSLCommerz", result.status);
        if (result.refund_ref_id) {
          refundIds.push(result.refund_ref_id);
          refundReports.push({ id: result.refund_ref_id, provider: "sslcommerz", amount: take / 100, status: String(result.status || "processing").toLowerCase() });
        }
        providers.push("sslcommerz");
        lastStatus = result.status || lastStatus;
      } else if (entry.leg.gateway === "bkash" && bkashCreds) {
        const ids = bkashLegs.get(entry.leg);
        const { withBkashToken } = await import("@/lib/payments/bkash-token");
        const result = await withBkashToken(bkashCreds, (token) =>
          refundBkashPayment({
            creds: bkashCreds,
            token,
            paymentId: String(ids?.paymentId || ""),
            trxId: String(ids?.trxId || ""),
            amount: take / 100,
            sku: "refund",
            reason: reason || "Order refund",
          }),
        );
        const status = String(result.refundTransactionStatus || "").toLowerCase();
        assertRefundNotRefused("bKash", status);
        if (result.refundTrxId) {
          refundIds.push(result.refundTrxId);
          refundReports.push({ id: result.refundTrxId, provider: "bkash", amount: take / 100, status: status || "pending" });
        }
        providers.push("bkash");
        lastStatus = status || lastStatus;
      } else if (entry.leg.gateway === "paymate" && paymateCreds) {
        const paymentId =
          entry.leg.part === "cod"
            ? entry.leg.paymentId
            : paymateLegs.get(entry.leg)?.paymentId || "";
        const result = await refundPaymatePayment({
          creds: paymateCreds,
          paymentId,
          amount: take / 100,
          reason: reason || "Order refund",
          // Per payment, so a retry of this refund asks for the same one.
          idempotencyKey: buildPaymateRefundKey(
            params.idempotencyKey ? `${params.idempotencyKey}:${paymentId}` : undefined,
          ),
        });
        const status = String(result.status || "pending").toLowerCase();
        assertRefundNotRefused("PayMate", status);
        if (result.id) {
          refundIds.push(result.id);
          refundReports.push({ id: result.id, provider: "paymate", amount: take / 100, status });
        }
        providers.push("paymate");
        lastStatus = status || lastStatus;
      }
    } catch (err) {
      if (refundIds.length === 0) {
        throw unknownOutcomeError(
          entry.leg.gateway === "stripe" ? "Stripe" : gatewayLabel(entry.leg.gateway),
          err,
        );
      }
      const message = err instanceof Error ? err.message : String(err);
      throw new PartialRefundError(
        `Part of this refund went through (${refundIds.join(", ")}) but the next part failed: ${message}. The part already refunded is recorded from the gateway's own notification — refund only the remainder again.`,
        {
          refundedAmount: refundedHundredths / 100,
          refundIds: [...refundIds],
          refundReports: [...refundReports],
          provider: providers[0] || "stripe",
          failure: message,
        },
      );
    }
    refundedHundredths += take;
    remaining -= take;
  }

  return {
    gatewayCalled: true,
    // Named for the charge refunded first. A refund spanning two gateways has
    // no single provider, and every id it raised is in `externalRefundIds`.
    provider: providers[0] || "manual",
    externalRefundId: refundIds[0],
    externalRefundIds: refundIds,
    refundReports,
    status: lastStatus,
  };
}
