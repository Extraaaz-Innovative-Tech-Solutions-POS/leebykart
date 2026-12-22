import { VendorSubscriptionPayment } from "@/models/vendorSubscriptionPayment.model";
import { syncVendorSubscriptionRefunds } from "@/lib/vendors/vendor-subscription-refunds";
import "server-only";

import type Stripe from "stripe";
import { connectDB } from "@/lib/db";
import { getSettings } from "@/models/settings.model";
import { PaymentTransaction } from "@/models/payment-transaction.model";
import { Order } from "@/models/order.model";
import { PlatformPayment } from "@/models/platformPayment.model";
import {
  resolveBkashCredentials,
  resolvePaymateCredentials,
  resolvePaystackCredentials,
  resolveRazorpayCredentials,
  resolveSslcommerzCredentials,
  resolveStripeCredentials,
} from "@/lib/settings/credentials";
import { getStripeForSecretKey } from "@/lib/payments/stripe";
import {
  fromRazorpayAmountSubunits,
  listRazorpayRefunds,
} from "@/lib/payments/razorpay";
import {
  fromPaystackAmountSubunits,
  listPaystackRefunds,
  listPaystackRefundsCreated,
} from "@/lib/payments/paystack";
import {
  getSslcommerzCredentials,
  querySslcommerzRefund,
} from "@/lib/payments/sslcommerz";
import {
  getPaymateCredentials,
  isPaymateRefundFailed,
  isPaymateRefundSucceeded,
  listPaymateRefunds,
} from "@/lib/payments/paymate";
import {
  getBkashCredentials,
  queryBkashRefunds,
  type BkashRefund,
} from "@/lib/payments/bkash";
import { withBkashToken } from "@/lib/payments/bkash-token";
import {
  readBkashRefund,
  readPaymateRefund,
  readRazorpayRefund,
  readSslcommerzRefund,
  reconcileGatewayRefundReading,
  reconcilePaystackRefunds,
  reconcileStripeOrderRefunds,
  reverseFailedGatewayRefund,
  reverseFailedOrderRefund,
} from "@/lib/orders/order-refund-sync";
import { RefundInFlightError } from "@/lib/orders/refund-in-flight";

/**
 * The hourly backstop for refunds, as `syncGatewayDisputes` is for disputes.
 *
 * The webhooks are the fast path. A refund made in a gateway's own dashboard,
 * or one that failed days after it was sent, reaches the books only through
 * them — and a webhook endpoint that was never subscribed, a Razorpay webhook
 * switched off after a day of errors, or a delivery that simply never came
 * lost it for good: the vendor was paid on a refunded sale, or a shopper whose
 * refund bounced was never paid at all.
 *
 * Every refund is applied exactly as its webhook would apply it, and applying
 * one twice changes nothing the second time, so each run re-reads the window
 * rather than remembering where it stopped. PayPal is left to its webhook: it
 * has no plain way to list refunds. SSLCommerz has neither a list nor a
 * webhook for refunds, and bKash's webhook carries payments only, so their
 * own refund rows are read back one by one.
 */

/** How far back a run looks. A card refund can fail weeks after it was sent. */
const REFUND_SYNC_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;

const PAGE_SIZE = 100;
const MAX_PAGES = 10;
const DEAD_STATUSES = new Set(["failed", "canceled", "cancelled"]);

type RefundSyncGateway =
  | "stripe"
  | "razorpay"
  | "paystack"
  | "sslcommerz"
  | "paymate"
  | "bkash";

interface GatewayRefundSync {
  status: "synced" | "not_configured" | "failed";
  checked: number;
  /** Refunds the books did not have, now recorded. */
  recorded: number;
  /** Refunds that failed at the gateway, now taken back off the books. */
  reversed: number;
  /** Left for the next run because a refund was being recorded on the order. */
  busy: number;
  failed: number;
  discoveryComplete?: boolean;
  failureDetails?: Array<{ recordId: string; error: string }>;
  error?: string;
}

type Settings = Awaited<ReturnType<typeof getSettings>>;

/**
 * The refund ids the books already hold, under any of the names a row keeps
 * them by. Only the rest are worth a round trip to the gateway.
 */
async function knownRefundIds(ids: string[]): Promise<Set<string>> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (unique.length === 0) return new Set();
  const rows = await PaymentTransaction.find({
    type: "refund",
    $or: [
      { externalId: { $in: unique } },
      { "metadata.gatewayRefundIds": { $in: unique } },
      { "metadata.gatewayAliasIds": { $in: unique } },
    ],
  })
    .select("status externalId metadata.gatewayRefundIds metadata.gatewayAliasIds metadata.cancellationRefund")
    .lean<
      Array<{
        externalId?: string;
        status?: string;
        metadata?: { cancellationRefund?: boolean; gatewayRefundIds?: unknown; gatewayAliasIds?: unknown };
      }>
    >();
  const known = new Set<string>();
  for (const row of rows) {
    // Accepted refunds still need the backstop to observe their final status.
    if (row.status === "pending" && row.metadata?.cancellationRefund) continue;
    if (row.externalId) known.add(String(row.externalId));
    for (const list of [row.metadata?.gatewayRefundIds, row.metadata?.gatewayAliasIds]) {
      if (Array.isArray(list)) list.forEach((id) => known.add(String(id)));
    }
  }
  return known;
}

async function tallied(
  tally: GatewayRefundSync,
  kind: "recorded" | "reversed",
  apply: () => Promise<number | boolean>,
  recordId: string,
) {
  tally.checked += 1;
  try {
    const result = await apply();
    if (typeof result === "number" ? result > 0 : result) tally[kind] += 1;
  } catch (error) {
    if (error instanceof RefundInFlightError) {
      tally.busy += 1;
      return;
    }
    tally.failed += 1;
    const details = (tally.failureDetails ??= []);
    if (details.length < 5) {
      details.push({ recordId, error: (error instanceof Error ? error.message : String(error)).slice(0, 300) });
    }
    console.error("Refund sync could not apply a refund:", recordId, error);
  }
}

async function syncStripeRefunds(
  settings: Settings,
  now: Date,
  tally: GatewayRefundSync,
): Promise<GatewayRefundSync["status"]> {
  const { secretKey } = resolveStripeCredentials(settings.payment?.stripe);
  if (!secretKey) return "not_configured";
  const stripe = getStripeForSecretKey(secretKey);

  const live: Stripe.Refund[] = [];
  let seen = 0;
  for await (const refund of stripe.refunds.list({
    created: { gte: Math.floor((now.getTime() - REFUND_SYNC_LOOKBACK_MS) / 1000) },
    limit: PAGE_SIZE,
  })) {
    if (++seen > MAX_PAGES * PAGE_SIZE) {
      tally.discoveryComplete = false;
      break;
    }
    if (DEAD_STATUSES.has(String(refund.status || ""))) {
      // Undone off the books if it was ever on them; nothing otherwise.
      await tallied(tally, "reversed", async () => await syncVendorSubscriptionRefunds({ payment_intent: refund.payment_intent }, stripe, now) || await reverseFailedOrderRefund(refund), refund.id);
    } else {
      live.push(refund);
    }
  }

  // Only the charges holding a refund the books have never seen, and only on
  // a payment this store has: the account also carries other environments'
  // and abandoned checkouts' payments, which would otherwise be read back
  // from Stripe every hour for nothing. Each is read once and reconciled as
  // its `charge.refunded` event would have been.
  const known = await knownRefundIds(live.map((refund) => refund.id));
  const unknown = live.filter((refund) => !known.has(refund.id));
  const intentOf = (refund: Stripe.Refund) =>
    typeof refund.payment_intent === "string"
      ? refund.payment_intent
      : refund.payment_intent?.id || "";
  const intents = Array.from(new Set(unknown.map(intentOf).filter(Boolean)));
  const ours = new Set<string>();
  if (intents.length > 0) {
    const [orders, payments, subscriptions] = await Promise.all([
      Order.find({
        $or: [
          { stripePaymentIntentId: { $in: intents } },
          { paymentId: { $in: intents } },
          { preorderBalancePaymentIntentId: { $in: intents } },
        ],
      })
        .select("stripePaymentIntentId paymentId preorderBalancePaymentIntentId")
        .lean<
          Array<{
            stripePaymentIntentId?: string;
            paymentId?: string;
            preorderBalancePaymentIntentId?: string;
          }>
        >(),
      PlatformPayment.find({ stripePaymentIntentId: { $in: intents } })
        .select("stripePaymentIntentId")
        .lean<Array<{ stripePaymentIntentId?: string | null }>>(),
      VendorSubscriptionPayment.find({ provider: "stripe", providerPaymentIntentId: { $in: intents } }).select("providerPaymentIntentId").lean(),
    ]);
    for (const order of orders) {
      for (const id of [
        order.stripePaymentIntentId,
        order.paymentId,
        order.preorderBalancePaymentIntentId,
      ]) {
        if (id) ours.add(String(id));
      }
    }
    for (const subscription of subscriptions) {
      if (subscription.providerPaymentIntentId) ours.add(subscription.providerPaymentIntentId);
    }
    for (const payment of payments) {
      if (payment.stripePaymentIntentId) ours.add(String(payment.stripePaymentIntentId));
    }
  }
  const chargeIds = new Set<string>();
  for (const refund of unknown) {
    if (!ours.has(intentOf(refund))) continue;
    const chargeId =
      typeof refund.charge === "string" ? refund.charge : refund.charge?.id;
    if (chargeId) chargeIds.add(chargeId);
  }
  for (const chargeId of chargeIds) {
    await tallied(tally, "recorded", async () => {
      const charge = await stripe.charges.retrieve(chargeId);
      const recorded = await reconcileStripeOrderRefunds(charge, stripe);
      // Or one of the marketplace's own payments — a boost, a subscription.
      const { processPlatformChargeRefunded } = await import("@/lib/boosts/boost-billing");
      const platform = await processPlatformChargeRefunded(charge);
      const subscription = await syncVendorSubscriptionRefunds(charge, stripe, now);
      return recorded > 0 || platform || subscription;
    }, chargeId);
  }
  return "synced";
}

async function syncRazorpayRefunds(
  settings: Settings,
  now: Date,
  tally: GatewayRefundSync,
): Promise<GatewayRefundSync["status"]> {
  const { keyId, keySecret } = resolveRazorpayCredentials(settings.payment?.razorpay);
  if (!keyId || !keySecret) return "not_configured";

  const from = Math.floor((now.getTime() - REFUND_SYNC_LOOKBACK_MS) / 1000);
  const to = Math.floor(now.getTime() / 1000);
  const listed = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const refunds = await listRazorpayRefunds({
      creds: { keyId, keySecret },
      from,
      to,
      count: PAGE_SIZE,
      skip: page * PAGE_SIZE,
    });
    listed.push(...refunds);
    if (refunds.length < PAGE_SIZE) break;
    if (page === MAX_PAGES - 1) tally.discoveryComplete = false;
  }

  const known = await knownRefundIds(listed.map((refund) => refund.id));
  for (const refund of listed) {
    const status = String(refund.status || "").toLowerCase();
    if (status === "failed") {
      await tallied(tally, "reversed", () =>
        reverseFailedGatewayRefund(refund.id, {
          amount:
            typeof refund.amount === "number" && refund.currency
              ? fromRazorpayAmountSubunits(refund.amount, refund.currency)
              : undefined,
          currency: refund.currency || undefined,
        }),
        refund.id,
      );
      continue;
    }
    if (known.has(refund.id)) continue;
    await tallied(tally, "recorded", async () => {
      const recorded = await reconcileGatewayRefundReading(readRazorpayRefund(refund));
      // Or one of the marketplace's own payments.
      const { syncRazorpayPlatformRefund } = await import(
        "@/lib/payments/platform-refund-sync"
      );
      const platform = refund.payment_id
        ? await syncRazorpayPlatformRefund({
            paymentId: refund.payment_id,
            creds: { keyId, keySecret },
          })
        : false;
      return recorded > 0 || platform;
    }, refund.id);
  }
  return "synced";
}

async function syncPaystackRefunds(
  settings: Settings,
  now: Date,
  tally: GatewayRefundSync,
): Promise<GatewayRefundSync["status"]> {
  const { secretKey } = resolvePaystackCredentials(settings.payment?.paystack);
  if (!secretKey) return "not_configured";

  const from = new Date(now.getTime() - REFUND_SYNC_LOOKBACK_MS);
  const listed = [];
  let pageCount = 1;
  for (let page = 1; page <= Math.min(pageCount, MAX_PAGES); page += 1) {
    const result = await listPaystackRefundsCreated({
      creds: { secretKey },
      from,
      to: now,
      page,
      perPage: PAGE_SIZE,
    });
    pageCount = result.pageCount;
    if (pageCount > MAX_PAGES) tally.discoveryComplete = false;
    listed.push(...result.refunds);
  }

  const known = await knownRefundIds(listed.map((refund) => String(refund.id)));
  // A transaction is read in full once: its refunds are what the webhook
  // reconciles too, chargeback refunds included.
  const transactions = new Map<string, { id?: string; reference?: string }>();
  for (const refund of listed) {
    const status = String(refund.status || "").toLowerCase();
    if (status === "failed") {
      const currency = String(refund.currency || "");
      await tallied(tally, "reversed", () =>
        reverseFailedGatewayRefund(String(refund.id), {
          amount:
            typeof refund.amount === "number" && currency
              ? fromPaystackAmountSubunits(refund.amount, currency)
              : undefined,
          currency: currency || undefined,
        }),
        String(refund.id),
      );
      continue;
    }
    if (known.has(String(refund.id))) continue;
    const transaction = refund.transaction;
    const id =
      transaction && typeof transaction === "object"
        ? String(transaction.id ?? "")
        : String(transaction ?? "");
    const reference =
      transaction && typeof transaction === "object"
        ? String(transaction.reference || refund.transaction_reference || "")
        : String(refund.transaction_reference || "");
    if (id || reference) transactions.set(id || reference, { id, reference });
  }
  for (const transaction of transactions.values()) {
    await tallied(tally, "recorded", async () => {
      const recorded = await reconcilePaystackRefunds({
        transaction,
        refunds: await listPaystackRefunds({ creds: { secretKey }, transaction }),
      });
      // Or one of the marketplace's own payments.
      const { syncPaystackPlatformRefund } = await import(
        "@/lib/payments/platform-refund-sync"
      );
      const platform = await syncPaystackPlatformRefund({ transaction, secretKey });
      return recorded > 0 || platform;
    }, transaction.id || transaction.reference || "unknown transaction");
  }
  return "synced";
}

/** Refund-query statuses after which an SSLCommerz refund never changes again. */
const SSLCOMMERZ_FINAL_REFUND_STATUSES = ["refunded", "cancelled", "failed"];

/**
 * SSLCommerz: no refund list and no refund webhook, so the candidates are the
 * books' own — refund rows on SSLCommerz in the lookback that still stand and
 * whose last reading was not final — each read back by its `refund_ref_id`.
 * `refunded` releases a return held for it; `cancelled` reverses the row.
 *
 * A refund made in the SSLCommerz panel never reaches here: there is nothing
 * to find it by. It is recorded by hand.
 */
async function syncSslcommerzRefunds(
  settings: Settings,
  now: Date,
  tally: GatewayRefundSync,
): Promise<GatewayRefundSync["status"]> {
  const resolved = resolveSslcommerzCredentials(settings.payment?.sslcommerz);
  if (!resolved.storeId || !resolved.storePassword) return "not_configured";
  const creds = getSslcommerzCredentials(resolved);

  const limit = PAGE_SIZE * MAX_PAGES;
  const rows = await PaymentTransaction.find({
    type: "refund",
    provider: "sslcommerz",
    $or: [{ status: "succeeded" }, { status: "pending", "metadata.cancellationRefund": true }],
    createdAt: { $gte: new Date(now.getTime() - REFUND_SYNC_LOOKBACK_MS) },
    "metadata.sslcommerzRefundStatus": { $nin: SSLCOMMERZ_FINAL_REFUND_STATUSES },
  })
    .sort({ createdAt: 1 })
    .limit(limit)
    .select("_id externalId grossAmount currency metadata.chargeExternalId")
    .lean<
      Array<{
        _id: unknown;
        externalId?: string;
        grossAmount?: number;
        currency?: string;
        metadata?: { chargeExternalId?: unknown };
      }>
    >();
  if (rows.length >= limit) tally.discoveryComplete = false;

  for (const row of rows) {
    const refundRefId = String(row.externalId || "");
    // No refund id of its own — recorded by hand, or an answer that never
    // named one: nothing to ask SSLCommerz by.
    if (!refundRefId || refundRefId === String(row.metadata?.chargeExternalId || "")) {
      continue;
    }
    const amount = Number(row.grossAmount || 0);
    const currency = row.currency || undefined;
    const markRead = (status: string) =>
      PaymentTransaction.updateOne(
        { _id: row._id },
        { $set: { "metadata.sslcommerzRefundStatus": status } },
      );

    let reading;
    try {
      reading = await querySslcommerzRefund({ creds, refundRefId });
    } catch (error) {
      tally.checked += 1;
      tally.failed += 1;
      const details = (tally.failureDetails ??= []);
      if (details.length < 5) {
        details.push({
          recordId: refundRefId,
          error: (error instanceof Error ? error.message : String(error)).slice(0, 300),
        });
      }
      continue;
    }
    const status = String(reading.status || "").toLowerCase();

    if (status === "cancelled" || status === "failed") {
      await tallied(tally, "reversed", async () => {
        const reversed = await reverseFailedGatewayRefund(refundRefId, {
          amount: amount > 0 ? amount : undefined,
          currency,
        });
        await markRead(status);
        return reversed;
      }, refundRefId);
      continue;
    }
    if (status === "refunded") {
      await tallied(tally, "recorded", async () => {
        // Marked only once applied: a refund being recorded on the order
        // right now (RefundInFlightError) is read again next run.
        const recorded = await reconcileGatewayRefundReading(
          readSslcommerzRefund(reading, { amount, currency }),
        );
        await markRead(status);
        return recorded;
      }, refundRefId);
      continue;
    }
    // `processing`: still on its way.
    tally.checked += 1;
  }
  return "synced";
}

/** Refund statuses after which a PayMate refund never changes again. */
const PAYMATE_FINAL_REFUND_STATUSES = ["succeeded", "cancelled", "failed"];

/**
 * PayMate: its `refund.succeeded` webhook runs this at once, and the hourly
 * run catches a delivery that never came. PayMate reads a refund back only
 * through its refund list, so the list is read once and the books' own refund
 * rows in the lookback that still stand, and whose last reading was not
 * final, are matched to it by refund id. `succeeded` releases a return held
 * for it; `cancelled`/`failed` reverses the row. A refund made in PayMate's
 * own portal never reaches here.
 */
async function syncPaymateRefunds(
  settings: Settings,
  now: Date,
  tally: GatewayRefundSync,
): Promise<GatewayRefundSync["status"]> {
  const resolved = resolvePaymateCredentials(settings.payment?.paymate);
  if (!resolved.apiKey) {
    return "not_configured";
  }
  const creds = getPaymateCredentials(resolved);

  const limit = PAGE_SIZE * MAX_PAGES;
  const rows = await PaymentTransaction.find({
    type: "refund",
    provider: "paymate",
    $or: [{ status: "succeeded" }, { status: "pending", "metadata.cancellationRefund": true }],
    createdAt: { $gte: new Date(now.getTime() - REFUND_SYNC_LOOKBACK_MS) },
    "metadata.paymateRefundStatus": { $nin: PAYMATE_FINAL_REFUND_STATUSES },
  })
    .sort({ createdAt: 1 })
    .limit(limit)
    .select("_id externalId grossAmount currency metadata.chargeExternalId")
    .lean<
      Array<{
        _id: unknown;
        externalId?: string;
        grossAmount?: number;
        currency?: string;
        metadata?: { chargeExternalId?: unknown };
      }>
    >();
  if (rows.length >= limit) tally.discoveryComplete = false;
  if (rows.length === 0) return "synced";

  const refunds = new Map(
    (await listPaymateRefunds({ creds }))
      .filter((refund) => refund.id)
      .map((refund) => [String(refund.id), refund]),
  );

  for (const row of rows) {
    const refundId = String(row.externalId || "");
    const paymentId = String(row.metadata?.chargeExternalId || "");
    if (!refundId || refundId === paymentId) continue;
    const reading = refunds.get(refundId);
    // Not on the list's first page, or not visible yet: asked again next run.
    if (!reading) {
      tally.checked += 1;
      continue;
    }
    const amount = Number(row.grossAmount || 0);
    const currency = row.currency || undefined;
    const status = String(reading.status || "").toLowerCase();
    const markRead = () =>
      PaymentTransaction.updateOne(
        { _id: row._id },
        { $set: { "metadata.paymateRefundStatus": status } },
      );

    if (isPaymateRefundFailed(status)) {
      await tallied(tally, "reversed", async () => {
        const reversed = await reverseFailedGatewayRefund(refundId, {
          amount: amount > 0 ? amount : undefined,
          currency,
        });
        await markRead();
        return reversed;
      }, refundId);
      continue;
    }
    if (isPaymateRefundSucceeded(status)) {
      await tallied(tally, "recorded", async () => {
        const recorded = await reconcileGatewayRefundReading(
          readPaymateRefund(reading, { amount, currency, paymentId }),
        );
        await markRead();
        return recorded;
      }, refundId);
      continue;
    }
    // `pending`: still on its way.
    tally.checked += 1;
  }
  return "synced";
}

/** PayMate's refunds read now — what its `refund.succeeded` webhook asks for. */
export async function syncPaymateRefundsNow(settings: Settings): Promise<void> {
  const tally: GatewayRefundSync = {
    status: "synced",
    checked: 0,
    recorded: 0,
    reversed: 0,
    busy: 0,
    failed: 0,
  };
  await syncPaymateRefunds(settings, new Date(), tally);
}

/** v2 refund statuses after which a bKash refund never changes again. */
const BKASH_FINAL_REFUND_STATUSES = ["completed", "failed", "cancelled", "declined"];

/**
 * bKash: its own refund rows in the lookback that still stand and whose last
 * reading was not final, read back through the v2 refund status — one call per
 * payment, which lists every refund on it — and matched by `refundTrxId`.
 * `completed` releases a return held for it; a failed one is reversed.
 */
async function syncBkashRefunds(
  settings: Settings,
  now: Date,
  tally: GatewayRefundSync,
): Promise<GatewayRefundSync["status"]> {
  const resolved = resolveBkashCredentials(settings.payment?.bkash);
  if (!resolved.username || !resolved.password || !resolved.appKey || !resolved.appSecret) {
    return "not_configured";
  }
  const creds = getBkashCredentials(resolved);

  const limit = PAGE_SIZE * MAX_PAGES;
  const rows = await PaymentTransaction.find({
    type: "refund",
    provider: "bkash",
    $or: [{ status: "succeeded" }, { status: "pending", "metadata.cancellationRefund": true }],
    createdAt: { $gte: new Date(now.getTime() - REFUND_SYNC_LOOKBACK_MS) },
    "metadata.bkashRefundStatus": { $nin: BKASH_FINAL_REFUND_STATUSES },
  })
    .sort({ createdAt: 1 })
    .limit(limit)
    .select("_id orderId externalId grossAmount currency metadata.chargeExternalId")
    .lean<
      Array<{
        _id: unknown;
        orderId?: unknown;
        externalId?: string;
        grossAmount?: number;
        currency?: string;
        metadata?: { chargeExternalId?: unknown };
      }>
    >();
  if (rows.length >= limit) tally.discoveryComplete = false;

  // One read per payment: the refund status lists every refund on it.
  const orderIds = [...new Set(rows.map((row) => String(row.orderId || "")).filter(Boolean))];
  const orders = await Order.find({ _id: { $in: orderIds } })
    .select("_id bkashPaymentId bkashTrxId paymentId codBalancePayment.bkashPaymentId codBalancePayment.bkashTrxId")
    .lean<
      Array<{
        _id: unknown;
        bkashPaymentId?: string;
        bkashTrxId?: string;
        paymentId?: string;
        codBalancePayment?: { bkashPaymentId?: string; bkashTrxId?: string } | null;
      }>
    >();
  const orderById = new Map(orders.map((order) => [String(order._id), order]));
  const refundsByOrder = new Map<string, BkashRefund[] | Error>();

  for (const row of rows) {
    const refundTrxId = String(row.externalId || "");
    // No refund id of its own — recorded by hand, or an answer that never
    // named one: nothing to match.
    if (!refundTrxId || refundTrxId === String(row.metadata?.chargeExternalId || "")) {
      continue;
    }
    const found = orderById.get(String(row.orderId || ""));
    // The rest of a cash-on-delivery advance order paid through bKash is a
    // payment of its own, named by the refund's charge id.
    const balance = found?.codBalancePayment;
    const onBalance =
      Boolean(balance?.bkashTrxId) &&
      String(row.metadata?.chargeExternalId || "") === balance?.bkashTrxId;
    const order = onBalance
      ? { bkashPaymentId: balance?.bkashPaymentId, bkashTrxId: balance?.bkashTrxId, paymentId: undefined }
      : found;
    const trxId = order?.bkashTrxId || order?.paymentId;
    if (!order?.bkashPaymentId || !trxId) continue;
    // One read per payment, not per order: an order may hold two.
    const orderKey = `${String(row.orderId || "")}:${trxId}`;

    if (!refundsByOrder.has(orderKey)) {
      try {
        refundsByOrder.set(
          orderKey,
          await withBkashToken(creds, (token) =>
            queryBkashRefunds({
              creds,
              token,
              paymentId: order.bkashPaymentId as string,
              trxId,
            }),
          ),
        );
      } catch (error) {
        refundsByOrder.set(orderKey, error instanceof Error ? error : new Error(String(error)));
      }
    }
    const listed = refundsByOrder.get(orderKey);
    if (listed instanceof Error) {
      tally.checked += 1;
      tally.failed += 1;
      const details = (tally.failureDetails ??= []);
      if (details.length < 5) {
        details.push({ recordId: refundTrxId, error: listed.message.slice(0, 300) });
      }
      continue;
    }
    const refund = listed?.find((entry) => String(entry.refundTrxId || "") === refundTrxId);
    if (!refund) {
      tally.checked += 1;
      continue;
    }
    const status = String(refund.refundTransactionStatus || "").toLowerCase();
    const amount = Number(row.grossAmount || 0);
    const currency = row.currency || undefined;
    const markRead = () =>
      PaymentTransaction.updateOne(
        { _id: row._id },
        { $set: { "metadata.bkashRefundStatus": status } },
      );

    if (["failed", "cancelled", "declined"].includes(status)) {
      await tallied(tally, "reversed", async () => {
        const reversed = await reverseFailedGatewayRefund(refundTrxId, {
          amount: amount > 0 ? amount : undefined,
          currency,
        });
        await markRead();
        return reversed;
      }, refundTrxId);
      continue;
    }
    if (status === "completed") {
      await tallied(tally, "recorded", async () => {
        const recorded = await reconcileGatewayRefundReading(
          readBkashRefund(refund, { trxId, amount, currency }),
        );
        await markRead();
        return recorded;
      }, refundTrxId);
      continue;
    }
    tally.checked += 1;
  }
  return "synced";
}

/**
 * Ask every gateway that can list its refunds about the recent ones, and
 * apply each exactly as its webhook would. One gateway failing does not stop
 * the others.
 */
export async function syncGatewayRefunds(
  options: { now?: Date } = {},
): Promise<Record<RefundSyncGateway, GatewayRefundSync>> {
  await connectDB();
  const settings = await getSettings();
  const now = options.now ?? new Date();

  const run = async (
    sync: (
      settings: Settings,
      now: Date,
      tally: GatewayRefundSync,
    ) => Promise<GatewayRefundSync["status"]>,
  ): Promise<GatewayRefundSync> => {
    const tally: GatewayRefundSync = {
      status: "synced",
      checked: 0,
      recorded: 0,
      reversed: 0,
      busy: 0,
      failed: 0,
    };
    try {
      tally.status = await sync(settings, now, tally);
    } catch (error) {
      tally.status = "failed";
      tally.error = (error instanceof Error ? error.message : String(error)).slice(0, 300);
    }
    return tally;
  };

  return {
    stripe: await run(syncStripeRefunds),
    razorpay: await run(syncRazorpayRefunds),
    paystack: await run(syncPaystackRefunds),
    sslcommerz: await run(syncSslcommerzRefunds),
    paymate: await run(syncPaymateRefunds),
    bkash: await run(syncBkashRefunds),
  };
}
