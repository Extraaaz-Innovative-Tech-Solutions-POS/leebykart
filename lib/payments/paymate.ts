import crypto from "crypto";
import { GatewayApiError } from "@/lib/payments/gateway-api-error";
import { paymatePaymentLinkCode } from "@/lib/payments/paymate-return";

/**
 * PayMate (Ethiopia), merchant API v1 at api.paymate.et, as the integration
 * guide on the merchant portal's Developers page describes it (the guide sits
 * behind the merchant's login; nothing is published anywhere else).
 *
 * A redirect gateway. For each payment the server opens a checkout session
 * with the store's server key and sends the payer to its `checkout_url`.
 * PayMate's page takes the payment, then opens our `return_url` with `status`
 * and `reference`. The result arrives as a signed webhook naming the payment
 * by `id`, and nothing settles until that payment is read back and says
 * `succeeded` — never on the return's `status` or a webhook's body.
 *
 * Amounts are integers in minor units (santim). Every error's message starts
 * "PayMate " so the shopper app's gateway-failure match recognises it.
 */

/**
 * Which payments count as money. PayMate's Sandbox is not a host or a key: it
 * is a wallet on the same checkout as the real ones, and the payer picks it and
 * taps "succeeded". `sandbox` lets those settle an order, for testing before
 * PayMate approves the business; `live` settles only what a real wallet took.
 */
export type PaymateMode = "sandbox" | "live";

const PAYMATE_API_BASE = "https://api.paymate.et";

const REQUEST_TIMEOUT_MS = 15_000;

/** PayMate takes birr only; its guide prices everything in ETB. */
export const PAYMATE_CURRENCIES = new Set(["ETB"]);

/** Our own references stay short; PayMate's example is "order-10482". */
export const PAYMATE_TRAN_ID_MAX_LENGTH = 30;

/** How old a webhook signature may be, per the guide. */
export const PAYMATE_SIGNATURE_TOLERANCE_SECONDS = 300;

export interface PaymateCredentials {
  apiKey: string;
  mode: PaymateMode;
}

/** A payment's `status`, in PayMate's own words. */
export type PaymatePaymentStatus =
  | "succeeded"
  | "pending"
  | "failed"
  | "cancelled"
  | (string & {});

/** One payment as `GET /v1/merchant/payments/{id}` and the webhook name it. */
export interface PaymatePayment {
  id?: string;
  status?: PaymatePaymentStatus;
  amount_minor?: number;
  currency?: string;
  /** `full` refunds only the whole amount; `partial` takes less too. */
  refund_type?: "full" | "partial" | (string & {});
  /**
   * The gateway that took it. The guide spells it `gateway_code` where a
   * payment is started and `gateway` where payments are filtered, without
   * showing a payment body, so both are read.
   */
  gateway_code?: string;
  gateway?: string;
  reference?: string;
}

export interface PaymateRefund {
  id?: string;
  status?: string;
  amount_minor?: number;
  currency?: string;
  payment_id?: string;
}

export interface PaymateWebhookEvent {
  event: string;
  payment?: PaymatePayment;
  refund?: PaymateRefund;
  /** Ours, from the checkout session the payment was taken through. */
  reference?: string;
}

export function getPaymateCredentials(params?: {
  apiKey?: string;
  mode?: PaymateMode;
}): PaymateCredentials {
  const apiKey = params?.apiKey || process.env.PAYMATE_API_KEY || "";
  const configuredMode = params?.mode || process.env.PAYMATE_MODE;
  // Live unless sandbox is asked for by name: a store left in sandbox mode
  // marks an order paid for anyone who picks the Sandbox wallet.
  const mode: PaymateMode = configuredMode === "sandbox" ? "sandbox" : "live";

  if (!apiKey) {
    throw new Error("PayMate is not configured. Missing the API key.");
  }

  return { apiKey, mode };
}

/**
 * What a reference was opened for. The prefix is how the webhook and the
 * return bridge send a payment to the right record before reading anything.
 */
export type PaymateTranIdKind = "checkout" | "pay_link" | "preorder_balance" | "rider_top_up";

const TRAN_ID_PREFIX: Record<PaymateTranIdKind, string> = {
  checkout: "pmt",
  pay_link: "pml",
  preorder_balance: "pmb",
  rider_top_up: "pmr",
};

/** `<prefix>-<16 of the record id>-<ms in base36>`, 29 characters. */
export function buildPaymateTranId(
  kind: PaymateTranIdKind,
  recordId: unknown,
  now = Date.now(),
): string {
  const id = String(recordId || "").replace(/[^a-zA-Z0-9]/g, "").slice(-16);
  return `${TRAN_ID_PREFIX[kind]}-${id}-${now.toString(36)}`.slice(
    0,
    PAYMATE_TRAN_ID_MAX_LENGTH,
  );
}

/** Which record a reference was opened for, or undefined for one we did not make. */
export function paymateTranIdKind(tranId: unknown): PaymateTranIdKind | undefined {
  const prefix = String(tranId || "").slice(0, 4);
  for (const [kind, value] of Object.entries(TRAN_ID_PREFIX)) {
    if (prefix === `${value}-`) return kind as PaymateTranIdKind;
  }
  return undefined;
}

export function isPaymatePaidStatus(status: unknown): boolean {
  return String(status || "").toLowerCase() === "succeeded";
}

/** A payment that will never be paid. The reference may still get another one. */
export function isPaymateClosedStatus(status: unknown): boolean {
  const normalized = String(status || "").toLowerCase();
  return normalized === "failed" || normalized === "cancelled";
}

export function isPaymateRefundSucceeded(status: unknown): boolean {
  return String(status || "").toLowerCase() === "succeeded";
}

export function isPaymateRefundFailed(status: unknown): boolean {
  const normalized = String(status || "").toLowerCase();
  return normalized === "failed" || normalized === "cancelled";
}

export function toPaymateMinor(amount: number): number {
  return Math.round(Number(amount) * 100);
}

/** The gateway a payment went through, lower-cased; "" when it does not say. */
export function paymateGatewayCode(payment: PaymatePayment): string {
  return String(payment.gateway_code || payment.gateway || "")
    .trim()
    .toLowerCase();
}

/**
 * Why a payment cannot settle an order under `mode`, or null when it can. A
 * live store refuses the Sandbox wallet, and also a payment that does not say
 * which gateway took it — that one is reported rather than guessed at.
 */
export function paymateMoneyRefusal(
  payment: PaymatePayment,
  mode: PaymateMode,
): "sandbox" | "unknown_gateway" | null {
  if (mode === "sandbox") return null;
  const gateway = paymateGatewayCode(payment);
  if (!gateway) return "unknown_gateway";
  return gateway === "sandbox" ? "sandbox" : null;
}

/** PayMate refuses a part refund of a payment whose `refund_type` is `full`. */
export function paymateRefundAllowed(
  payment: PaymatePayment,
  amountMinor: number,
): boolean {
  if (String(payment.refund_type || "").toLowerCase() !== "full") return true;
  return amountMinor === payment.amount_minor;
}

/**
 * `Paymate-Signature: t=<unix>,v1=<hex>`, where v1 is the hex HMAC-SHA256 of
 * `t + "." + raw body` keyed with the webhook's endpoint secret. Compared in
 * constant time; a timestamp more than five minutes off is refused.
 */
export function verifyPaymateSignature(params: {
  rawBody: string;
  header: string | null | undefined;
  secret: string;
  nowSeconds?: number;
}): boolean {
  const { rawBody, header, secret } = params;
  if (!header || !secret) return false;

  const parts: Record<string, string> = {};
  for (const part of header.split(",")) {
    const index = part.indexOf("=");
    if (index > 0) parts[part.slice(0, index).trim()] = part.slice(index + 1).trim();
  }
  const t = Number(parts.t);
  const now = params.nowSeconds ?? Date.now() / 1000;
  if (!t || Math.abs(now - t) > PAYMATE_SIGNATURE_TOLERANCE_SECONDS) return false;

  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${parts.t}.${rawBody}`, "utf8")
    .digest();
  const given = Buffer.from(parts.v1 ?? "", "hex");
  return given.length === expected.length && crypto.timingSafeEqual(expected, given);
}

const asObject = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/** A webhook body, or null for one that is not a PayMate event. */
export function readPaymateWebhookEvent(body: unknown): PaymateWebhookEvent | null {
  const value = asObject(body);
  if (!value || typeof value.event !== "string" || !value.event) return null;
  const payment = asObject(value.payment) as PaymatePayment | undefined;
  const reference =
    typeof value.reference === "string"
      ? value.reference
      : typeof payment?.reference === "string"
        ? payment.reference
        : undefined;
  return {
    event: value.event,
    payment,
    refund: asObject(value.refund) as PaymateRefund | undefined,
    reference,
  };
}

/**
 * The record inside an answer. The guide shows request bodies but not the
 * envelopes around answers, so a `data` (or the record's own name) wrapper is
 * taken off when there is one.
 */
function unwrapObject(data: unknown, key?: string): Record<string, unknown> {
  const value = asObject(data) ?? {};
  return asObject(value.data) ?? (key ? asObject(value[key]) : undefined) ?? value;
}

function unwrapList(data: unknown, key: string): Record<string, unknown>[] {
  const value = asObject(data);
  const list = Array.isArray(data)
    ? data
    : Array.isArray(value?.data)
      ? value.data
      : Array.isArray(value?.[key])
        ? value[key]
        : [];
  return (list as unknown[]).filter((item): item is Record<string, unknown> =>
    Boolean(asObject(item)),
  );
}

function errorMessageOf(data: unknown): string | undefined {
  const value = asObject(data);
  if (!value) return undefined;
  if (typeof value.message === "string" && value.message) return value.message;
  if (typeof value.error === "string" && value.error) return value.error;
  const nested = asObject(value.error);
  return typeof nested?.message === "string" && nested.message ? nested.message : undefined;
}

/** `creds` null calls a public endpoint, which the guide says never to send the key to. */
async function paymateFetch(
  creds: PaymateCredentials | null,
  path: string,
  init: { method: "GET" | "POST"; body?: unknown; idempotencyKey?: string },
  action: string,
): Promise<unknown> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (creds) headers.Authorization = `Bearer ${creds.apiKey}`;
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  if (init.idempotencyKey) headers["Idempotency-Key"] = init.idempotencyKey;

  let response: Response;
  try {
    response = await fetch(`${PAYMATE_API_BASE}${path}`, {
      method: init.method,
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (error) {
    // No status: the request never got an answer, which
    // `isRetryableGatewayError` reads as an outage. The name is kept, because
    // a refund reads it to tell "not known whether it went" from a refusal.
    const failure = new Error(
      `PayMate ${action} failed: ${error instanceof Error ? error.message : "no response"}`,
      { cause: error },
    );
    if (error instanceof Error) failure.name = error.name;
    throw failure;
  }

  const text = await response.text();
  let data: unknown = undefined;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      // Non-JSON body; reported below.
    }
  }

  if (!response.ok) {
    throw new GatewayApiError(
      `PayMate ${action} failed: ${errorMessageOf(data) || `HTTP ${response.status}`}`,
      response.status,
    );
  }
  if (data === undefined) {
    const preview = text.trim().slice(0, 200);
    throw new GatewayApiError(
      `PayMate ${action} failed: invalid response${preview ? ` (${preview})` : ""}`,
      502,
    );
  }
  return data;
}

/**
 * Opens PayMate's checkout for one payment and answers the page to send the
 * payer to. The same reference within about 30 minutes answers the same page;
 * after that the old page has expired and a new one is opened.
 *
 * `phone` prefills the wallet number (see `paymateWalletPhone`); left out, the
 * payer types their own.
 */
export async function createPaymateCheckoutSession(params: {
  creds: PaymateCredentials;
  reference: string;
  amount: number;
  currency: string;
  returnUrl: string;
  description: string;
  phone?: string;
}): Promise<{ checkoutUrl: string }> {
  const amountMinor = toPaymateMinor(params.amount);
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
    throw new GatewayApiError("PayMate checkout session failed: invalid amount", 400);
  }
  const data = await paymateFetch(
    params.creds,
    "/v1/merchant/checkout-sessions",
    {
      method: "POST",
      body: {
        amount_minor: amountMinor,
        currency: params.currency.toUpperCase(),
        reference: params.reference,
        return_url: params.returnUrl,
        description: params.description.slice(0, 255) || "Order",
        ...(params.phone ? { phone: params.phone } : {}),
      },
    },
    "checkout session",
  );
  const checkoutUrl = unwrapObject(data, "session").checkout_url;
  if (typeof checkoutUrl !== "string" || !/^https:\/\//i.test(checkoutUrl)) {
    throw new GatewayApiError("PayMate checkout session failed: no checkout_url", 502);
  }
  return { checkoutUrl };
}

/** One payment, with its current status — what every settlement reads. */
export async function getPaymatePayment(params: {
  creds: PaymateCredentials;
  paymentId: string;
}): Promise<PaymatePayment> {
  const data = await paymateFetch(
    params.creds,
    `/v1/merchant/payments/${encodeURIComponent(params.paymentId)}`,
    { method: "GET" },
    "payment read",
  );
  return unwrapObject(data, "payment") as PaymatePayment;
}

/**
 * A refund's own key, so the same refund asked twice is one refund: PayMate
 * answers a repeated key with the refund it already made.
 */
export function buildPaymateRefundKey(idempotencyKey?: string): string {
  const seed = idempotencyKey
    ? crypto.createHash("sha256").update(idempotencyKey).digest("hex").slice(0, 40)
    : `${Date.now().toString(36)}${crypto.randomBytes(12).toString("hex")}`;
  return `refund-${seed}`;
}

/** Refunds part or all of a succeeded payment (the key needs the Refunds scope). */
export async function refundPaymatePayment(params: {
  creds: PaymateCredentials;
  paymentId: string;
  amount: number;
  reason: string;
  idempotencyKey: string;
}): Promise<PaymateRefund> {
  const data = await paymateFetch(
    params.creds,
    `/v1/merchant/payments/${encodeURIComponent(params.paymentId)}/refunds`,
    {
      method: "POST",
      idempotencyKey: params.idempotencyKey,
      body: {
        amount_minor: toPaymateMinor(params.amount),
        reason: (params.reason || "Refund").slice(0, 255),
      },
    },
    "refund",
  );
  return unwrapObject(data, "refund") as PaymateRefund;
}

/** The store's refunds, newest first — how a refund still in progress is read again. */
export async function listPaymateRefunds(params: {
  creds: PaymateCredentials;
}): Promise<PaymateRefund[]> {
  const data = await paymateFetch(
    params.creds,
    "/v1/merchant/refunds",
    { method: "GET" },
    "refund list",
  );
  return unwrapList(data, "refunds") as PaymateRefund[];
}

/**
 * Checks the key the way checkout will use it: listing payments needs the
 * Payments scope, and a session for one birr that nobody opens needs Checkout
 * (the guide: "nothing is saved until the customer pays"). Refunds cannot be
 * tried without a payment to refund.
 */
export async function testPaymateCredentials(params: {
  creds: PaymateCredentials;
  returnUrl: string;
  /** Also checked, when the store saved one: see `getPaymatePaymentLink`. */
  paymentLinkCode?: string;
}): Promise<void> {
  await paymateFetch(params.creds, "/v1/merchant/payments", { method: "GET" }, "payments read");
  await createPaymateCheckoutSession({
    creds: params.creds,
    reference: `storify-test-${Date.now().toString(36)}`,
    amount: 1,
    currency: "ETB",
    returnUrl: params.returnUrl,
    description: "Storify connection test",
  });
  if (params.paymentLinkCode) await getPaymatePaymentLink(params.paymentLinkCode);
}

/**
 * Reads an active payment link by its code — PayMate's public read, made
 * without the API key. A code PayMate does not know, or a link no longer
 * active, is refused with PayMate's own error. Checkout does not use the link:
 * each order still opens its own checkout session.
 */
export async function getPaymatePaymentLink(code: string): Promise<Record<string, unknown>> {
  const data = await paymateFetch(
    null,
    `/v1/public/checkout/links/${encodeURIComponent(paymatePaymentLinkCode(code))}`,
    { method: "GET" },
    "payment link read",
  );
  return unwrapObject(data, "link");
}
