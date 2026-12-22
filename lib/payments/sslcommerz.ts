import crypto from "crypto";
import { GatewayApiError } from "@/lib/payments/gateway-api-error";

/**
 * SSLCommerz (Bangladesh), API v4.
 *
 * A redirect gateway: checkout opens a session, the payer finishes on
 * SSLCommerz's hosted page (cards, bKash, Nagad, internet banking), and the
 * result comes back twice — the browser's form POST to the return URL and the
 * IPN's server-to-server form POST. Neither body is trusted: the validation
 * API (by `val_id`) or the transaction query (by `tran_id`) is the only thing
 * that settles an order.
 *
 * Every call is a form or a query string, answered with JSON, and every
 * error's message starts "SSLCommerz " so the shopper app's gateway-failure
 * match (`lib/api-core/shop/checkout/redirect.ts`) recognises it.
 */

export type SslcommerzMode = "sandbox" | "live";

const SSLCOMMERZ_API_BASE: Record<SslcommerzMode, string> = {
  sandbox: "https://sandbox.sslcommerz.com",
  live: "https://securepay.sslcommerz.com",
};

const SESSION_PATH = "/gwprocess/v4/api.php";
const VALIDATION_PATH = "/validator/api/validationserverAPI.php";
/** Transaction query, refund and refund query all share this one path. */
const MERCHANT_TRANS_PATH = "/validator/api/merchantTransIDvalidationAPI.php";

const REQUEST_TIMEOUT_MS = 15_000;

/**
 * Currencies SSLCommerz settles. The gateway quotes in other currencies by
 * converting to BDT at its own rate, which leaves the order's amount and the
 * charged amount apart by an exchange rate nobody agreed to — so the store
 * offers it under BDT only.
 */
export const SSLCOMMERZ_CURRENCIES = new Set(["BDT"]);

/** The smallest and largest session SSLCommerz opens, in taka. */
export const SSLCOMMERZ_MIN_AMOUNT = 10;
export const SSLCOMMERZ_MAX_AMOUNT = 500_000;

/** SSLCommerz refuses a `tran_id` (and a `refund_trans_id`) longer than this. */
export const SSLCOMMERZ_TRAN_ID_MAX_LENGTH = 30;

export interface SslcommerzCredentials {
  storeId: string;
  storePassword: string;
  mode: SslcommerzMode;
}

/** A transaction's status as the validation API and the transaction query name it. */
export type SslcommerzTransactionStatus =
  | "VALID"
  | "VALIDATED"
  | "INVALID_TRANSACTION"
  | "PENDING"
  | "FAILED"
  | "CANCELLED"
  | "UNATTEMPTED"
  | "EXPIRED"
  | (string & {});

/**
 * One transaction as the validation API (by `val_id`) and the transaction
 * query (by `tran_id`, one `element[]` row) return it. Money is a decimal
 * string in major units.
 */
export interface SslcommerzTransaction {
  status?: SslcommerzTransactionStatus;
  tran_id?: string;
  val_id?: string;
  /** In BDT, converted by SSLCommerz when the session was in another currency. */
  amount?: string;
  /** What the store is paid after SSLCommerz's fee, in BDT. */
  store_amount?: string;
  currency?: string;
  bank_tran_id?: string;
  card_type?: string;
  card_brand?: string;
  /** The currency the session was opened in, and the amount in that currency. */
  currency_type?: string;
  currency_amount?: string;
  /** 0 = safe, 1 = risky: SSLCommerz wants the merchant to look before shipping. */
  risk_level?: string | number;
  risk_title?: string;
  tran_date?: string;
  validated_on?: string;
  value_a?: string;
  value_b?: string;
  value_c?: string;
  value_d?: string;
  APIConnect?: string;
  error?: string;
}

/** The transaction query's answer for one `tran_id`. */
export interface SslcommerzTransactionQuery {
  APIConnect?: string;
  no_of_trans_found?: number | string;
  element?: SslcommerzTransaction[];
}

export interface SslcommerzRefundResponse {
  APIConnect?: string;
  bank_tran_id?: string;
  trans_id?: string;
  refund_ref_id?: string;
  /** `success`, `failed` or `processing`. */
  status?: string;
  errorReason?: string;
}

export interface SslcommerzRefundQueryResponse {
  APIConnect?: string;
  bank_tran_id?: string;
  tran_id?: string;
  refund_ref_id?: string;
  initiated_on?: string;
  refunded_on?: string;
  /** `refunded`, `processing` or `cancelled`. */
  status?: string;
  errorReason?: string;
}

interface SslcommerzSessionResponse {
  status?: string;
  failedreason?: string;
  sessionkey?: string;
  GatewayPageURL?: string;
}

export interface SslcommerzSession {
  sessionKey: string;
  gatewayPageUrl: string;
}

export interface SslcommerzAddress {
  name: string;
  address1: string;
  address2?: string;
  city: string;
  state?: string;
  postcode: string;
  country: string;
}

export function getSslcommerzApiBaseUrl(mode: SslcommerzMode) {
  return SSLCOMMERZ_API_BASE[mode];
}

export function getSslcommerzCredentials(params?: {
  storeId?: string;
  storePassword?: string;
  mode?: SslcommerzMode;
}): SslcommerzCredentials {
  const storeId = params?.storeId || process.env.SSLCOMMERZ_STORE_ID || "";
  const storePassword =
    params?.storePassword || process.env.SSLCOMMERZ_STORE_PASSWORD || "";
  const configuredMode = params?.mode || process.env.SSLCOMMERZ_MODE;
  const mode: SslcommerzMode = configuredMode === "live" ? "live" : "sandbox";

  if (!storeId || !storePassword) {
    throw new Error(
      "SSLCommerz is not configured. Missing store ID or store password.",
    );
  }

  return { storeId, storePassword, mode };
}

/**
 * What a `tran_id` was opened for. The prefix is how the IPN and the return
 * bridge send a notification to the right record before reading anything.
 */
export type SslcommerzTranIdKind =
  | "checkout"
  | "pay_link"
  | "preorder_balance"
  | "platform"
  | "rider_top_up";

const TRAN_ID_PREFIX: Record<SslcommerzTranIdKind, string> = {
  checkout: "ssl",
  pay_link: "slp",
  preorder_balance: "slb",
  platform: "slv",
  rider_top_up: "slr",
};

/**
 * A fresh `tran_id` for one session: `<prefix>-<16 of the record id>-<ms in
 * base36>`, 29 characters.
 *
 * SSLCommerz caps it at 30, which rules out both Pesapal's `psp-<18>-<ts>` (31)
 * and the platform payments' `BOOST-`/`VSUB-`/`VCOM-` references (~38). The
 * prefixes here never start with one of those, so a platform reference and a
 * checkout `tran_id` can never be mistaken for each other.
 */
export function buildSslcommerzTranId(
  kind: SslcommerzTranIdKind,
  recordId: unknown,
  now = Date.now(),
): string {
  const id = String(recordId || "").replace(/[^a-zA-Z0-9]/g, "").slice(-16);
  return `${TRAN_ID_PREFIX[kind]}-${id}-${now.toString(36)}`.slice(
    0,
    SSLCOMMERZ_TRAN_ID_MAX_LENGTH,
  );
}

/** Which record a `tran_id` was opened for, or undefined for one we did not make. */
export function sslcommerzTranIdKind(
  tranId: unknown,
): SslcommerzTranIdKind | undefined {
  const prefix = String(tranId || "").slice(0, 4);
  for (const [kind, value] of Object.entries(TRAN_ID_PREFIX)) {
    if (prefix === `${value}-`) return kind as SslcommerzTranIdKind;
  }
  return undefined;
}

/** True for the statuses that mean the money was taken. */
export function isSslcommerzPaidStatus(status: unknown): boolean {
  const normalized = String(status || "").toUpperCase();
  return normalized === "VALID" || normalized === "VALIDATED";
}

/** True for the statuses after which the session will never be paid. */
export function isSslcommerzClosedStatus(status: unknown): boolean {
  const normalized = String(status || "").toUpperCase();
  return (
    normalized === "FAILED" ||
    normalized === "CANCELLED" ||
    normalized === "EXPIRED" ||
    normalized === "UNATTEMPTED" ||
    normalized === "INVALID_TRANSACTION"
  );
}

/** A decimal string SSLCommerz sent, in minor units (poisha). */
export function toSslcommerzMinorUnits(amount: unknown): number {
  const value = Number(amount);
  if (!Number.isFinite(value)) return NaN;
  return Math.round(value * 100);
}

function md5(value: string) {
  return crypto.createHash("md5").update(value, "utf8").digest("hex");
}

/**
 * Checks the `verify_sign` on a return or IPN body: the md5 of the fields named
 * in `verify_key`, plus `store_passwd = md5(password)`, sorted by name and
 * joined `k=v&…`.
 *
 * A cheap first filter only. It says the body came from someone holding the
 * store password; it does not say the money arrived — that is the validation
 * API's job, and nothing settles on this alone.
 */
export function verifySslcommerzSignature(
  fields: Record<string, string | undefined>,
  storePassword: string,
): boolean {
  const verifySign = String(fields.verify_sign || "").trim().toLowerCase();
  const verifyKey = String(fields.verify_key || "");
  if (!verifySign || !verifyKey || !storePassword) return false;

  const signed: Record<string, string> = {};
  for (const key of verifyKey.split(",")) {
    const name = key.trim();
    if (name) signed[name] = String(fields[name] ?? "");
  }
  signed.store_passwd = md5(storePassword);

  const payload = Object.keys(signed)
    .sort()
    .map((key) => `${key}=${signed[key]}`)
    .join("&");
  const expected = md5(payload);
  if (expected.length !== verifySign.length) return false;
  return crypto.timingSafeEqual(
    Buffer.from(expected, "utf8"),
    Buffer.from(verifySign, "utf8"),
  );
}

async function sslcommerzFetch<T>(
  url: string,
  init: RequestInit,
  action: string,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: { Accept: "application/json", ...init.headers },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (error) {
    // No status: the request never got an answer, which
    // `isRetryableGatewayError` reads as an outage. The name (TimeoutError,
    // AbortError, TypeError "fetch failed") is kept, because a refund reads
    // it to tell "not known whether it went" from a refusal.
    const failure = new Error(
      `SSLCommerz ${action} failed: ${
        error instanceof Error ? error.message : "no response"
      }`,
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
    const reason =
      (data &&
        typeof data === "object" &&
        (((data as { failedreason?: unknown }).failedreason as string) ||
          ((data as { errorReason?: unknown }).errorReason as string))) ||
      `HTTP ${response.status}`;
    throw new GatewayApiError(
      `SSLCommerz ${action} failed: ${reason}`,
      response.status,
    );
  }
  if (!data || typeof data !== "object") {
    const preview = text.trim().slice(0, 200);
    throw new GatewayApiError(
      `SSLCommerz ${action} failed: invalid response${preview ? ` (${preview})` : ""}`,
      502,
    );
  }
  return data as T;
}

/**
 * `APIConnect` on the merchant-transaction path: `DONE` is an answer, the rest
 * are refusals of the request itself — `INVALID_REQUEST` (bad parameters),
 * `FAILED` (wrong store or password), `INACTIVE` (the store, or the refund
 * API, is not switched on — live refunds also need the server's IP
 * whitelisted).
 */
function assertApiConnect(
  data: { APIConnect?: string; errorReason?: string },
  action: string,
) {
  const apiConnect = String(data.APIConnect || "").toUpperCase();
  if (apiConnect === "DONE") return;
  throw Object.assign(
    new GatewayApiError(
      `SSLCommerz ${action} failed: ${
        data.errorReason || apiConnect || "no APIConnect in the answer"
      }`,
      apiConnect === "INVALID_REQUEST" ? 400 : apiConnect ? 403 : 502,
    ),
    { apiConnect: apiConnect || undefined },
  );
}

/**
 * A refund's own key, `refund_trans_id` (≤30 characters). Derived from the
 * caller's idempotency key when it has one, so the same refund asked twice
 * carries the same key; random otherwise.
 */
export function buildSslcommerzRefundTransId(idempotencyKey?: string): string {
  const seed = idempotencyKey
    ? crypto.createHash("sha256").update(idempotencyKey).digest("hex")
    : `${Date.now().toString(36)}${crypto.randomBytes(12).toString("hex")}`;
  return `rf-${seed}`.slice(0, SSLCOMMERZ_TRAN_ID_MAX_LENGTH);
}

/** The `APIConnect` a refused merchant-transaction call carried, if any. */
export function sslcommerzApiConnectOf(error: unknown): string | undefined {
  const value = (error as { apiConnect?: unknown } | null | undefined)?.apiConnect;
  return typeof value === "string" ? value : undefined;
}

function moneyString(amount: number) {
  return (Math.round(Number(amount || 0) * 100) / 100).toFixed(2);
}

/**
 * Opens a hosted-payment session for `amount` and answers the page to send the
 * payer to. `shipping` absent = a digital-only order (`shipping_method: NO`).
 */
export async function createSslcommerzSession(params: {
  creds: SslcommerzCredentials;
  tranId: string;
  amount: number;
  currency: string;
  successUrl: string;
  failUrl: string;
  cancelUrl: string;
  ipnUrl?: string;
  productName: string;
  productCategory: string;
  productProfile: "physical-goods" | "non-physical-goods" | "general";
  numOfItem: number;
  customer: SslcommerzAddress & { email: string; phone: string };
  shipping?: SslcommerzAddress;
  valueA?: string;
  valueB?: string;
  valueC?: string;
  valueD?: string;
}): Promise<SslcommerzSession> {
  const form = new URLSearchParams({
    store_id: params.creds.storeId,
    store_passwd: params.creds.storePassword,
    total_amount: moneyString(params.amount),
    currency: params.currency.toUpperCase(),
    tran_id: params.tranId,
    success_url: params.successUrl,
    fail_url: params.failUrl,
    cancel_url: params.cancelUrl,
    product_name: params.productName.slice(0, 255) || "Order",
    product_category: params.productCategory.slice(0, 100) || "General",
    product_profile: params.productProfile,
    num_of_item: String(Math.max(1, Math.round(params.numOfItem || 1))),
    cus_name: params.customer.name,
    cus_email: params.customer.email,
    cus_add1: params.customer.address1,
    cus_add2: params.customer.address2 || "",
    cus_city: params.customer.city,
    cus_state: params.customer.state || "",
    cus_postcode: params.customer.postcode,
    cus_country: params.customer.country,
    cus_phone: params.customer.phone,
    shipping_method: params.shipping ? "YES" : "NO",
  });
  if (params.shipping) {
    form.set("ship_name", params.shipping.name);
    form.set("ship_add1", params.shipping.address1);
    form.set("ship_add2", params.shipping.address2 || "");
    form.set("ship_city", params.shipping.city);
    form.set("ship_state", params.shipping.state || "");
    form.set("ship_postcode", params.shipping.postcode);
    form.set("ship_country", params.shipping.country);
  }
  if (params.ipnUrl) form.set("ipn_url", params.ipnUrl);
  if (params.valueA) form.set("value_a", params.valueA);
  if (params.valueB) form.set("value_b", params.valueB);
  if (params.valueC) form.set("value_c", params.valueC);
  if (params.valueD) form.set("value_d", params.valueD);

  const data = await sslcommerzFetch<SslcommerzSessionResponse>(
    `${getSslcommerzApiBaseUrl(params.creds.mode)}${SESSION_PATH}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    },
    "session",
  );
  if (
    String(data.status || "").toUpperCase() !== "SUCCESS" ||
    !data.GatewayPageURL ||
    !data.sessionkey
  ) {
    throw new GatewayApiError(
      `SSLCommerz session failed: ${data.failedreason || data.status || "no gateway page"}`,
      422,
    );
  }
  return { sessionKey: data.sessionkey, gatewayPageUrl: data.GatewayPageURL };
}

/** Reads one payment by the `val_id` the return or IPN carried. */
export async function validateSslcommerzPayment(params: {
  creds: SslcommerzCredentials;
  valId: string;
}): Promise<SslcommerzTransaction> {
  const query = new URLSearchParams({
    val_id: params.valId,
    store_id: params.creds.storeId,
    store_passwd: params.creds.storePassword,
    v: "1",
    format: "json",
  });
  return sslcommerzFetch<SslcommerzTransaction>(
    `${getSslcommerzApiBaseUrl(params.creds.mode)}${VALIDATION_PATH}?${query.toString()}`,
    { method: "GET" },
    "validation",
  );
}

/**
 * Every payment SSLCommerz holds under one `tran_id` — the read that needs no
 * `val_id`, so a sweep, a verify without a return, and a credentials test can
 * all use it.
 */
export async function querySslcommerzTransaction(params: {
  creds: SslcommerzCredentials;
  tranId: string;
}): Promise<SslcommerzTransactionQuery> {
  const query = new URLSearchParams({
    tran_id: params.tranId,
    store_id: params.creds.storeId,
    store_passwd: params.creds.storePassword,
    format: "json",
  });
  const data = await sslcommerzFetch<SslcommerzTransactionQuery>(
    `${getSslcommerzApiBaseUrl(params.creds.mode)}${MERCHANT_TRANS_PATH}?${query.toString()}`,
    { method: "GET" },
    "transaction query",
  );
  assertApiConnect(data, "transaction query");
  return {
    ...data,
    element: Array.isArray(data.element) ? data.element : [],
  };
}

/**
 * Asks SSLCommerz to refund part or all of one payment. `refundTransId` is the
 * refund's own key (≤30 characters), so the same refund sent twice is one
 * refund. Answers `refund_ref_id`, the handle the refund's status is read by.
 */
export async function refundSslcommerzPayment(params: {
  creds: SslcommerzCredentials;
  bankTranId: string;
  refundTransId: string;
  amount: number;
  remarks: string;
  referenceId?: string;
}): Promise<SslcommerzRefundResponse> {
  const query = new URLSearchParams({
    bank_tran_id: params.bankTranId,
    refund_trans_id: params.refundTransId.slice(0, SSLCOMMERZ_TRAN_ID_MAX_LENGTH),
    refund_amount: moneyString(params.amount),
    refund_remarks: (params.remarks || "Refund").slice(0, 255),
    store_id: params.creds.storeId,
    store_passwd: params.creds.storePassword,
    v: "1",
    format: "json",
  });
  if (params.referenceId) query.set("refe_id", params.referenceId.slice(0, 50));
  const data = await sslcommerzFetch<SslcommerzRefundResponse>(
    `${getSslcommerzApiBaseUrl(params.creds.mode)}${MERCHANT_TRANS_PATH}?${query.toString()}`,
    { method: "GET" },
    "refund",
  );
  assertApiConnect(data, "refund");
  return data;
}

/** One refund's status by the `refund_ref_id` the refund call answered. */
export async function querySslcommerzRefund(params: {
  creds: SslcommerzCredentials;
  refundRefId: string;
}): Promise<SslcommerzRefundQueryResponse> {
  const query = new URLSearchParams({
    refund_ref_id: params.refundRefId,
    store_id: params.creds.storeId,
    store_passwd: params.creds.storePassword,
    format: "json",
  });
  const data = await sslcommerzFetch<SslcommerzRefundQueryResponse>(
    `${getSslcommerzApiBaseUrl(params.creds.mode)}${MERCHANT_TRANS_PATH}?${query.toString()}`,
    { method: "GET" },
    "refund query",
  );
  assertApiConnect(data, "refund query");
  return data;
}

/**
 * Checks the store ID and password with a transaction query for a `tran_id`
 * that cannot exist: SSLCommerz answers `APIConnect: DONE` (with nothing
 * found) only to a store it recognises.
 */
export async function testSslcommerzCredentials(creds: SslcommerzCredentials) {
  await querySslcommerzTransaction({
    creds,
    tranId: `storify-test-${Date.now().toString(36)}`,
  });
}
