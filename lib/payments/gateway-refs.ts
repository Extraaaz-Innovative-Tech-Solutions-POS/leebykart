/**
 * The bKash, SSLCommerz and PayMate references an order is found by — and a pay
 * link's on Razorpay, Paystack and Pesapal — carried in one
 * indexed list (`Order.gatewayRefs`).
 *
 * Each reference is what a gateway's notification, the payer's return and the
 * expiry sweep find a payment by, and must name one order only: the
 * idempotency of every settlement rests on it. Ten references, one unique index
 * each, took `orders` past MongoDB's 64 indexes a collection may hold, so each
 * is also written to `gatewayRefs` as `<kind>:<value>` and one unique multikey
 * index holds them all. The fields stay what the code reads and writes; the
 * order model's hooks keep the list in step with every write of one of them
 * (models/order.model.ts).
 *
 * A reference's kind is what it is at the gateway, not where on the order it
 * sits: a bKash payment is one payment whether the checkout, a pay link or a
 * pre-order balance created it, so it may name one order only.
 */

const GATEWAY_REF_KINDS = {
  bkashPaymentId: "bkash:payment",
  payLinkBkashPaymentId: "bkash:payment",
  preorderBalanceBkashPaymentId: "bkash:payment",
  bkashMerchantInvoiceNumber: "bkash:invoice",
  payLinkBkashInvoiceNumber: "bkash:invoice",
  preorderBalanceBkashInvoiceNumber: "bkash:invoice",
  bkashTrxId: "bkash:trx",
  sslcommerzTranId: "sslcommerz:tran",
  payLinkSslcommerzTranId: "sslcommerz:tran",
  preorderBalanceSslcommerzTranId: "sslcommerz:tran",
  paymateTranId: "paymate:tran",
  payLinkPaymateTranId: "paymate:tran",
  preorderBalancePaymateTranId: "paymate:tran",
  paymatePaymentId: "paymate:payment",
  payLinkPaymatePaymentId: "paymate:payment",
  preorderBalancePaymatePaymentId: "paymate:payment",
  // The pay link's own on the gateways whose checkout references keep their
  // one-field indexes: listed so a link raises no index of its own.
  payLinkRazorpayOrderId: "razorpay:order",
  payLinkPaystackReference: "paystack:reference",
  payLinkPesapalMerchantReference: "pesapal:merchant",
  payLinkPesapalOrderTrackingId: "pesapal:tracking",
} as const;

export type GatewayRefField = keyof typeof GATEWAY_REF_KINDS;

export const GATEWAY_REF_FIELDS = Object.keys(GATEWAY_REF_KINDS) as GatewayRefField[];

export function isGatewayRefField(field: string): field is GatewayRefField {
  return Object.prototype.hasOwnProperty.call(GATEWAY_REF_KINDS, field);
}

/** The list entry for one reference. */
export function gatewayRef(field: GatewayRefField, value: string): string {
  return `${GATEWAY_REF_KINDS[field]}:${value}`;
}

/**
 * The filter that finds an order by one reference: the list's entry (which the
 * index answers) and the field itself, so the match is exactly the field's, as
 * when each field had its own index.
 */
export function byGatewayRef(field: GatewayRefField, value: string): Record<string, string> {
  return { gatewayRefs: gatewayRef(field, value), [field]: value };
}

/** The list entries for the references a document or a `$set` holds. */
export function gatewayRefsOf(values: Record<string, unknown>): string[] {
  const refs: string[] = [];
  for (const field of GATEWAY_REF_FIELDS) {
    const value = values[field];
    if (typeof value === "string" && value !== "") refs.push(gatewayRef(field, value));
  }
  return refs;
}

/**
 * The gateway ids of the rest of a cash-on-delivery advance order paid online
 * (`Order.codBalancePayment`, lib/payments/cod-balance.ts). They sit inside
 * that sub-document, where no index reaches them, so each is listed too —
 * `cod-balance:<field>:<value>` — and a gateway's report of a refund or a
 * dispute on that payment finds its order through the list's one index.
 * Named by the field, so two gateways' ids can never meet in it.
 */
export const COD_BALANCE_REF_FIELDS = [
  "stripePaymentIntentId",
  "paypalCaptureId",
  "razorpayPaymentId",
  "paystackTransactionId",
  "paystackReference",
  "pesapalConfirmationCode",
  "sslcommerzBankTranId",
  "bkashTrxId",
  "paymatePaymentId",
] as const;

export type CodBalanceRefField = (typeof COD_BALANCE_REF_FIELDS)[number];

export function isCodBalanceRefField(field: string): field is CodBalanceRefField {
  return (COD_BALANCE_REF_FIELDS as readonly string[]).includes(field);
}

/** The list entry for one id of that rest's payment. */
export function codBalanceGatewayRef(field: CodBalanceRefField, value: string): string {
  return `cod-balance:${field}:${value}`;
}

/** The list entries for the ids a balance payment holds. */
export function codBalanceGatewayRefsOf(values: Record<string, unknown> | null | undefined): string[] {
  const refs: string[] = [];
  for (const field of COD_BALANCE_REF_FIELDS) {
    const value = values?.[field];
    if (typeof value === "string" && value !== "") refs.push(codBalanceGatewayRef(field, value));
  }
  return refs;
}
