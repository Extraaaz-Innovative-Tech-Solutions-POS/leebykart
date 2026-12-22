import "server-only";
import { PaymentTransaction } from "@/models/payment-transaction.model";
import { Order } from "@/models/order.model";
import { getSettings } from "@/models/settings.model";
import { resolveStripeCredentials, resolvePayPalCredentials, resolvePaystackCredentials, resolveRazorpayCredentials, resolveSslcommerzCredentials, resolvePaymateCredentials, resolveBkashCredentials } from "@/lib/settings/credentials";
import { getStripeForSecretKey, fromStripeAmount } from "./stripe";
import { fetchPayPalRefund } from "./paypal";
import { fetchPaystackRefund, fromPaystackAmountSubunits } from "./paystack";
import { fetchRazorpayRefund, fromRazorpayAmountSubunits } from "./razorpay";
import { getSslcommerzCredentials, querySslcommerzRefund } from "./sslcommerz";
import { getPaymateCredentials, listPaymateRefunds, type PaymateRefund } from "./paymate";
import { getBkashCredentials, queryBkashRefunds } from "./bkash";
import { recordBizGatewayRefundReport } from "@/lib/orders/order-refund-sync";

const providerStatuses: Record<string, ReadonlySet<string>> = {
  stripe: new Set(["succeeded", "pending", "requires_action", "failed", "canceled"]),
  paypal: new Set(["completed", "pending", "failed", "cancelled"]),
  razorpay: new Set(["processed", "created", "pending", "failed"]),
  paystack: new Set(["processed", "pending", "processing", "failed", "needs_attention"]),
  sslcommerz: new Set(["refunded", "success", "processing", "failed", "cancelled"]),
  paymate: new Set(["succeeded", "pending", "failed", "cancelled"]),
  bkash: new Set(["completed", "pending", "processing", "failed", "cancelled", "declined"]),
};
const settledOrPending: Record<string, ReadonlySet<string>> = {
  stripe: new Set(["succeeded", "pending", "requires_action"]),
  paypal: new Set(["completed", "pending"]),
  razorpay: new Set(["processed", "created", "pending"]),
  paystack: new Set(["processed", "pending", "processing", "needs_attention"]),
  sslcommerz: new Set(["refunded", "success", "processing"]),
  paymate: new Set(["succeeded", "pending"]),
  bkash: new Set(["completed", "pending", "processing"]),
};

/** Refresh existing provider identities. No provider create call is ever retried here. */
export async function refreshBizRefundReports(receiptId: unknown): Promise<void> {
  const row = await PaymentTransaction.findOne({ _id: receiptId, status: "pending", type: "refund", bizOperationId: { $exists: true }, bizOperationLeg: "gateway", "metadata.bizHeadroomReserved": true })
    .select("orderId provider externalId currency grossAmount bizOperationId bizOperationLeg metadata")
    .lean<{ orderId: unknown; provider: string; externalId?: string; currency: string; grossAmount: number; bizOperationId: string; bizOperationLeg: string; metadata?: { gatewayRefundIds?: string[]; bizGatewayReports?: Record<string, { provider?: string }> } } | null>();
  if (!row) return;
  const ids = [...new Set([row.externalId, ...(row.metadata?.gatewayRefundIds || [])].filter((id): id is string => Boolean(id)))];
  const settings = await getSettings();
  const stripeCredentials = resolveStripeCredentials(settings.payment?.stripe);
  // A lost Stripe answer can be found by its exact immutable operation tags
  // on this order's own charges. Missing identities on other providers stay unknown.
  if (stripeCredentials.secretKey) {
    const order = await Order.findById(row.orderId).select("stripePaymentIntentId paymentId preorderBalancePaymentIntentId").lean<{ stripePaymentIntentId?: string; paymentId?: string; preorderBalancePaymentIntentId?: string } | null>();
    const intents = [...new Set([order?.stripePaymentIntentId || order?.paymentId, order?.preorderBalancePaymentIntentId].filter((id): id is string => Boolean(id?.startsWith("pi_"))))];
    const stripe = getStripeForSecretKey(stripeCredentials.secretKey);
    for (const intent of intents) {
      const refunds = await stripe.refunds.list({ payment_intent: intent, limit: 100 });
      for (const report of refunds.data) {
        if (report.metadata?.storifyBizOperationId !== row.bizOperationId || report.metadata?.storifyBizOperationLeg !== row.bizOperationLeg) continue;
        const reportedIntent = typeof report.payment_intent === "string" ? report.payment_intent : report.payment_intent?.id;
        if (reportedIntent !== intent) continue;
        if (report.currency.toUpperCase() !== row.currency.toUpperCase()) throw new Error("Refund evidence currency differs from its receipt");
        if (!providerStatuses.stripe.has(String(report.status || ""))) throw new Error("Unrecognized Stripe refund status");
        await recordBizGatewayRefundReport(row.orderId, { id: report.id, amount: fromStripeAmount(report.amount, report.currency), live: ["succeeded", "pending", "requires_action"].includes(String(report.status)), gatewayStatus: String(report.status), gatewayProvider: "stripe", bizOperation: { id: row.bizOperationId, leg: row.bizOperationLeg } });
      }
    }
  }
  // PayMate reads a refund back only through its list, so it is read once.
  let paymateRefunds: PaymateRefund[] | undefined;
  for (const id of ids) {
    const provider = row.metadata?.bizGatewayReports?.[id]?.provider || row.provider;
    let amount: number; let status: string; let currency: string; let returnedId: string;
    if (provider === "stripe" && stripeCredentials.secretKey) {
      const refund = await getStripeForSecretKey(stripeCredentials.secretKey).refunds.retrieve(id);
      amount = fromStripeAmount(refund.amount, refund.currency); status = String(refund.status || ""); currency = refund.currency; returnedId = refund.id;
    } else if (provider === "paypal") {
      const credentials = resolvePayPalCredentials(settings.payment?.paypal);
      if (!credentials.clientId || !credentials.clientSecret) continue;
      const refund = await fetchPayPalRefund({ creds: { clientId: credentials.clientId, clientSecret: credentials.clientSecret, mode: credentials.mode }, refundId: id });
      amount = Number(refund.amount?.value); status = String(refund.status || ""); currency = refund.amount?.currency_code || ""; returnedId = refund.id;
    } else if (provider === "razorpay") {
      const credentials = resolveRazorpayCredentials(settings.payment?.razorpay);
      if (!credentials.keyId || !credentials.keySecret) continue;
      const refund = await fetchRazorpayRefund({ creds: { keyId: credentials.keyId, keySecret: credentials.keySecret }, refundId: id });
      currency = refund.currency || ""; amount = fromRazorpayAmountSubunits(Number(refund.amount), currency); status = String(refund.status || ""); returnedId = refund.id;
    } else if (provider === "paystack") {
      const credentials = resolvePaystackCredentials(settings.payment?.paystack);
      if (!credentials.secretKey) continue;
      const refund = await fetchPaystackRefund({ creds: { secretKey: credentials.secretKey }, refundId: id });
      currency = refund.currency || ""; amount = fromPaystackAmountSubunits(Number(refund.amount), currency); status = String(refund.status || ""); returnedId = String(refund.id);
    } else if (provider === "sslcommerz") {
      const credentials = resolveSslcommerzCredentials(settings.payment?.sslcommerz);
      if (!credentials.storeId || !credentials.storePassword) continue;
      const refund = await querySslcommerzRefund({ creds: getSslcommerzCredentials(credentials), refundRefId: id });
      // The refund query names neither amount nor currency: the receipt's own
      // report of this refund (or the receipt) is the amount it was sent for.
      const reported = (row.metadata?.bizGatewayReports?.[id] as { amount?: number } | undefined)?.amount;
      currency = row.currency; amount = Number(reported ?? row.grossAmount); status = String(refund.status || ""); returnedId = String(refund.refund_ref_id || "");
    } else if (provider === "paymate") {
      const credentials = resolvePaymateCredentials(settings.payment?.paymate);
      if (!credentials.apiKey) continue;
      paymateRefunds ??= await listPaymateRefunds({ creds: getPaymateCredentials(credentials) });
      const refund = paymateRefunds.find((entry) => String(entry.id || "") === id);
      if (!refund) continue;
      // PayMate's guide does not show a refund's body: what it names is used,
      // and the receipt's own report (or the receipt) fills what it does not.
      const reported = (row.metadata?.bizGatewayReports?.[id] as { amount?: number } | undefined)?.amount;
      currency = refund.currency || row.currency;
      amount = refund.amount_minor != null ? Number(refund.amount_minor) / 100 : Number(reported ?? row.grossAmount);
      status = String(refund.status || "").toLowerCase(); returnedId = String(refund.id || "");
    } else if (provider === "bkash") {
      const credentials = resolveBkashCredentials(settings.payment?.bkash);
      if (!credentials.username || !credentials.password || !credentials.appKey || !credentials.appSecret) continue;
      const order = await Order.findById(row.orderId).select("bkashPaymentId bkashTrxId paymentId").lean<{ bkashPaymentId?: string; bkashTrxId?: string; paymentId?: string } | null>();
      const trxId = order?.bkashTrxId || order?.paymentId;
      if (!order?.bkashPaymentId || !trxId) continue;
      const creds = getBkashCredentials(credentials);
      const { withBkashToken } = await import("./bkash-token");
      const refunds = await withBkashToken(creds, (token) => queryBkashRefunds({ creds, token, paymentId: order.bkashPaymentId as string, trxId }));
      const refund = refunds.find((entry) => String(entry.refundTrxId || "") === id);
      if (!refund) continue;
      const reported = (row.metadata?.bizGatewayReports?.[id] as { amount?: number } | undefined)?.amount;
      currency = row.currency; amount = Number(refund.refundAmount ?? reported ?? row.grossAmount); status = String(refund.refundTransactionStatus || "").toLowerCase(); returnedId = String(refund.refundTrxId || "");
    } else continue;
    if (returnedId !== id || currency.toUpperCase() !== row.currency.toUpperCase()) throw new Error("Refund evidence differs from its stored provider identity");
    if (!providerStatuses[provider]?.has(status.toLowerCase())) throw new Error("Unrecognized provider refund status");
    await recordBizGatewayRefundReport(row.orderId, { id, amount, live: settledOrPending[provider].has(status.toLowerCase()), gatewayStatus: status, gatewayProvider: provider });
  }
}
