import { GatewayApiError } from "@/lib/payments/gateway-api-error";

/**
 * bKash Tokenized Checkout (Bangladesh's mobile wallet).
 *
 * A redirect gateway with one sharp edge: **the money moves on Execute**, a
 * call this app makes after the payer approves on bKash's page — not on the
 * approval, and not on its own. So Execute is only ever called for a checkout
 * that can still take the money (`capturesOnVerify`), and an Execute whose
 * answer is lost is never repeated: the payment is read back with Query
 * instead, because a second Execute is refused at best.
 *
 * Every call needs an `id_token` that bKash grants at most twice an hour per
 * account (`lib/payments/bkash-token.ts` holds it); this module only takes one.
 * Errors start "bKash " so the shopper app's gateway-failure match recognises
 * them, and every amount is sent to two decimals — never rounded to whole
 * taka, which would leave the books and the charge a few poisha apart.
 */

export type BkashMode = "sandbox" | "live";

const BKASH_HOST: Record<BkashMode, string> = {
  sandbox: "https://tokenized.sandbox.bka.sh",
  live: "https://tokenized.pay.bka.sh",
};

/** The Tokenized Checkout API, under the version the neighbour app ran against. */
const CHECKOUT_PATH = "/v1.2.0-beta/tokenized/checkout";
/**
 * Refunds are the official v2 API at the host's root. The neighbour app put
 * this path behind the v1.2.0-beta base instead, which bKash's docs do not
 * show — one of the first things to confirm in the sandbox.
 */
const REFUND_PATH = "/v2/tokenized-checkout/refund/payment";

const REQUEST_TIMEOUT_MS = 30_000;

/** bKash is a taka wallet. */
export const BKASH_CURRENCIES = new Set(["BDT"]);

/** bKash's checkout mode for a one-off payment without an agreement. */
const CHECKOUT_MODE = "0011";

export interface BkashCredentials {
  username: string;
  password: string;
  appKey: string;
  appSecret: string;
  mode: BkashMode;
}

/** What a grant or a refresh answers. */
export interface BkashToken {
  idToken: string;
  refreshToken?: string;
  /** Seconds, as bKash states it (3600). */
  expiresIn: number;
}

/** A payment as Create, Execute, Query and Search answer it. */
export interface BkashPayment {
  paymentID?: string;
  trxID?: string;
  /** `Initiated`, `Completed`, `Cancelled`, `Failed`, `Expired`… */
  transactionStatus?: string;
  amount?: string;
  currency?: string;
  merchantInvoiceNumber?: string;
  payerReference?: string;
  customerMsisdn?: string;
  paymentExecuteTime?: string;
  statusCode?: string;
  statusMessage?: string;
}

export interface BkashCreatedPayment {
  paymentID: string;
  bkashURL: string;
}

export interface BkashRefund {
  originalTrxId?: string;
  refundTrxId?: string;
  /** `Completed`, or a refund still on its way. */
  refundTransactionStatus?: string;
  refundAmount?: string;
  completedTime?: string;
}

/** bKash's documented error codes (from the neighbour app's table, which was tested). */
export const BKASH_ERROR_CODES: Record<string, string> = {
  "503": "System is undergoing maintenance. Please try again later",
  "2001": "Invalid App Key",
  "2002": "Invalid Payment ID",
  "2003": "Process failed",
  "2004": "Invalid firstPaymentDate",
  "2005": "Invalid frequency",
  "2006": "Invalid amount",
  "2007": "Invalid currency",
  "2008": "Invalid intent",
  "2009": "Invalid Wallet",
  "2010": "Invalid OTP",
  "2011": "Invalid PIN",
  "2012": "Invalid Receiver MSISDN",
  "2013": "Resend Limit Exceeded",
  "2014": "Wrong PIN",
  "2015": "Wrong PIN count exceeded",
  "2016": "Wrong verification code",
  "2017": "Wrong verification limit exceeded",
  "2018": "OTP verification time expired",
  "2019": "PIN verification time expired",
  "2020": "Exception Occurred",
  "2021": "Invalid Mandate ID",
  "2022": "The mandate does not exist",
  "2023": "Insufficient Balance",
  "2024": "Exception occurred",
  "2025": "Invalid request body",
  "2026": "The reversal amount cannot be greater than the original transaction amount",
  "2027": "The mandate corresponding to the payer reference number already exists and cannot be created again",
  "2028": "Reverse failed because the transaction serial number does not exist",
  "2029": "Duplicate for all transactions",
  "2030": "Invalid mandate request type",
  "2031": "Invalid merchant invoice number",
  "2032": "Invalid transfer type",
  "2033": "Transaction not found",
  "2034": "The transaction cannot be reversed because the original transaction has been reversed",
  "2035": "Reverse failed because the initiator has no permission to reverse the transaction",
  "2036": "The direct debit mandate is not in Active state",
  "2037": "The account of the debit party is in a state which prohibits execution of this transaction",
  "2038": "Debit party identity tag prohibits execution of this transaction",
  "2039": "The account of the credit party is in a state which prohibits execution of this transaction",
  "2040": "Credit party identity tag prohibits execution of this transaction",
  "2041": "Credit party identity is in a state which does not support the current service",
  "2042": "Reverse failed because the initiator has no permission to reverse the transaction.",
  "2043": "The security credential of the subscriber is incorrect.",
  "2044": "Identity has not subscribed to a product that contains the expected service or the identity is not in Active status.",
  "2045": "The MSISDN of the customer does not exist.",
  "2046": "Identity has not subscribed to a product that contains requested service.",
  "2047": "TLV Data Format Error",
  "2048": "Invalid Payer Reference",
  "2049": "Invalid Merchant Callback URL",
  "2050": "Agreement already exists between payer and merchant",
  "2051": "Invalid Agreement ID",
  "2052": "Agreement is in incomplete state",
  "2053": "Agreement has already been cancelled",
  "2054": "Agreement execution pre-requisite hasn't been met",
  "2055": "Invalid Agreement State",
  "2056": "Invalid Payment State",
  "2057": "Not a bKash Account",
  "2058": "Not a Customer Wallet",
  "2059": "Multiple OTP request for a single session denied",
  "2060": "Payment execution pre-requisite hasn't been met",
  "2061": "This action can only be performed by the agreement or payment initiator party",
  "2062": "The payment has already been completed",
  "2063": "Mode is not valid as per request data",
  "2064": "This product mode currently unavailable",
  "2065": "Mendatory field missing",
  "2066": "Agreement is not shared with other merchant",
  "2067": "Invalid permission",
  "2068": "Transaction has already been completed",
  "2069": "Transaction has already been cancelled",
  "2116": "The agreement execution has already been completed",
  "2117": "The payment execution has already been completed",
  "2118": "The Platform value is invalid",
  "2119": "The authorized payment has already been processed",
};

/**
 * Codes that say the payment was executed already — by an earlier Execute
 * whose answer was lost, or a racing one. Never a reason to Execute again:
 * the payment is read back with Query.
 */
const ALREADY_EXECUTED_CODES = new Set(["2062", "2068", "2117"]);

/** bKash's own server failing, rather than refusing: worth asking again. */
const OUTAGE_CODES = new Set(["503", "2020", "2024"]);

/** bKash answered with an error of its own, carrying its code. */
export class BkashApiError extends GatewayApiError {
  constructor(
    message: string,
    status: number,
    readonly code?: string,
  ) {
    super(message, status);
    this.name = "BkashApiError";
  }
}

/** Whether an Execute was refused because the payment was executed already. */
export function isBkashAlreadyExecuted(error: unknown): boolean {
  return error instanceof BkashApiError && ALREADY_EXECUTED_CODES.has(String(error.code));
}

/** A token bKash no longer accepts (expired early, revoked): worth one fresh try. */
export function isBkashTokenRejected(error: unknown): boolean {
  return (
    error instanceof GatewayApiError &&
    (error.status === 401 || error.status === 403) &&
    !(error instanceof BkashApiError && error.code)
  );
}

export function getBkashHost(mode: BkashMode) {
  return BKASH_HOST[mode];
}

export function getBkashCredentials(params?: {
  username?: string;
  password?: string;
  appKey?: string;
  appSecret?: string;
  mode?: BkashMode;
}): BkashCredentials {
  const username = params?.username || process.env.BKASH_USERNAME || "";
  const password = params?.password || process.env.BKASH_PASSWORD || "";
  const appKey = params?.appKey || process.env.BKASH_APP_KEY || "";
  const appSecret = params?.appSecret || process.env.BKASH_APP_SECRET || "";
  const configuredMode = params?.mode || process.env.BKASH_MODE;
  const mode: BkashMode = configuredMode === "live" ? "live" : "sandbox";

  if (!username || !password || !appKey || !appSecret) {
    throw new Error(
      "bKash is not configured. Missing username, password, app key or app secret.",
    );
  }
  return { username, password, appKey, appSecret, mode };
}

/** An amount as bKash takes it: a decimal string to two places. */
export function bkashMoney(amount: number): string {
  return (Math.round(Number(amount || 0) * 100) / 100).toFixed(2);
}

/** A decimal string bKash sent, in poisha. */
export function toBkashMinorUnits(amount: unknown): number {
  const value = Number(amount);
  if (!Number.isFinite(value)) return NaN;
  return Math.round(value * 100);
}

/** Where a payment stands, from its `transactionStatus`. */
export function bkashPaymentState(
  payment: Pick<BkashPayment, "transactionStatus"> | null | undefined,
): "completed" | "pending" | "failed" {
  const status = String(payment?.transactionStatus || "").toLowerCase();
  if (status === "completed") return "completed";
  if (["cancelled", "canceled", "failed", "expired", "declined"].includes(status)) {
    return "failed";
  }
  return "pending";
}

function messageOf(data: unknown): string | undefined {
  if (!data || typeof data !== "object") return undefined;
  const record = data as Record<string, unknown>;
  for (const key of ["statusMessage", "errorMessage", "message", "msg"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function codeOf(data: unknown): string | undefined {
  if (!data || typeof data !== "object") return undefined;
  const record = data as Record<string, unknown>;
  for (const key of ["statusCode", "errorCode", "internalCode"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number") return String(value);
  }
  return undefined;
}

async function bkashFetch<T>(
  url: string,
  init: { headers: Record<string, string>; body: Record<string, unknown> },
  action: string,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...init.headers,
      },
      body: JSON.stringify(init.body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (error) {
    // No answer at all. The name (TimeoutError, AbortError, TypeError "fetch
    // failed") is kept: an Execute or a refund reads it as "not known".
    const failure = new Error(
      `bKash ${action} failed: ${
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
      // Reported below.
    }
  }

  const code = codeOf(data);
  const documented = code ? BKASH_ERROR_CODES[code] : undefined;
  const reason = documented || messageOf(data) || `HTTP ${response.status}`;
  if (!response.ok) {
    throw new BkashApiError(
      `bKash ${action} failed: ${reason}${code ? ` (code ${code})` : ""}`,
      response.status,
      code,
    );
  }
  if (!data || typeof data !== "object") {
    throw new GatewayApiError(`bKash ${action} failed: invalid response`, 502);
  }
  // bKash answers its refusals with HTTP 200 and a code other than 0000.
  if (code && code !== "0000") {
    throw new BkashApiError(
      `bKash ${action} failed: ${reason} (code ${code})`,
      OUTAGE_CODES.has(code) ? 503 : 422,
      code,
    );
  }
  return data as T;
}

function tokenHeaders(creds: BkashCredentials) {
  return { username: creds.username, password: creds.password };
}

function readToken(data: {
  id_token?: unknown;
  refresh_token?: unknown;
  expires_in?: unknown;
}, action: string): BkashToken {
  if (typeof data.id_token !== "string" || !data.id_token) {
    throw new GatewayApiError(`bKash ${action} failed: no id_token`, 502);
  }
  const expiresIn = Number(data.expires_in);
  return {
    idToken: data.id_token,
    refreshToken:
      typeof data.refresh_token === "string" && data.refresh_token
        ? data.refresh_token
        : undefined,
    expiresIn: Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600,
  };
}

/**
 * A new `id_token`. **Counted against bKash's limit of two grants or
 * refreshes an hour** — call only through `lib/payments/bkash-token.ts`.
 */
export async function grantBkashToken(creds: BkashCredentials): Promise<BkashToken> {
  const data = await bkashFetch<Record<string, unknown>>(
    `${getBkashHost(creds.mode)}${CHECKOUT_PATH}/token/grant`,
    {
      headers: tokenHeaders(creds),
      body: { app_key: creds.appKey, app_secret: creds.appSecret },
    },
    "token grant",
  );
  return readToken(data, "token grant");
}

/** A fresh `id_token` from a refresh token. Counted like a grant. */
export async function refreshBkashToken(
  creds: BkashCredentials,
  refreshToken: string,
): Promise<BkashToken> {
  const data = await bkashFetch<Record<string, unknown>>(
    `${getBkashHost(creds.mode)}${CHECKOUT_PATH}/token/refresh`,
    {
      headers: tokenHeaders(creds),
      body: {
        app_key: creds.appKey,
        app_secret: creds.appSecret,
        refresh_token: refreshToken,
      },
    },
    "token refresh",
  );
  return readToken(data, "token refresh");
}

function authorized(creds: BkashCredentials, token: string) {
  return { Authorization: token, "X-App-Key": creds.appKey };
}

/**
 * Opens a payment for `amount` and answers the page to send the payer to.
 * bKash appends `paymentID`, `status` and `signature` to `callbackURL` when the
 * payer comes back; none of them is final.
 */
export async function createBkashPayment(params: {
  creds: BkashCredentials;
  token: string;
  amount: number;
  payerReference: string;
  merchantInvoiceNumber: string;
  callbackUrl: string;
}): Promise<BkashCreatedPayment> {
  const data = await bkashFetch<BkashPayment & { bkashURL?: string }>(
    `${getBkashHost(params.creds.mode)}${CHECKOUT_PATH}/create`,
    {
      headers: authorized(params.creds, params.token),
      body: {
        mode: CHECKOUT_MODE,
        payerReference: params.payerReference.slice(0, 255) || " ",
        callbackURL: params.callbackUrl,
        amount: bkashMoney(params.amount),
        currency: "BDT",
        intent: "sale",
        merchantInvoiceNumber: params.merchantInvoiceNumber.slice(0, 255),
      },
    },
    "create payment",
  );
  if (!data.paymentID || !data.bkashURL) {
    throw new GatewayApiError("bKash create payment failed: no payment page", 502);
  }
  return { paymentID: data.paymentID, bkashURL: data.bkashURL };
}

/**
 * Takes the money. Only ever called once per payment, and only for a checkout
 * that can still take it; a lost answer is followed by Query, never by another
 * Execute (`isBkashAlreadyExecuted` names the refusal a repeat gets).
 */
export async function executeBkashPayment(params: {
  creds: BkashCredentials;
  token: string;
  paymentID: string;
}): Promise<BkashPayment> {
  return bkashFetch<BkashPayment>(
    `${getBkashHost(params.creds.mode)}${CHECKOUT_PATH}/execute`,
    {
      headers: authorized(params.creds, params.token),
      body: { paymentID: params.paymentID },
    },
    "execute payment",
  );
}

/** Where one payment stands, by `paymentID`. Moves no money. */
export async function queryBkashPayment(params: {
  creds: BkashCredentials;
  token: string;
  paymentID: string;
}): Promise<BkashPayment> {
  return bkashFetch<BkashPayment>(
    `${getBkashHost(params.creds.mode)}${CHECKOUT_PATH}/payment/status`,
    {
      headers: authorized(params.creds, params.token),
      body: { paymentID: params.paymentID },
    },
    "query payment",
  );
}

/** One transaction by `trxID` — what the webhook names. Moves no money. */
export async function searchBkashTransaction(params: {
  creds: BkashCredentials;
  token: string;
  trxID: string;
}): Promise<BkashPayment> {
  return bkashFetch<BkashPayment>(
    `${getBkashHost(params.creds.mode)}${CHECKOUT_PATH}/general/searchTransaction`,
    {
      headers: authorized(params.creds, params.token),
      body: { trxID: params.trxID },
    },
    "search transaction",
  );
}

/**
 * Refunds part or all of one payment (v2). bKash allows up to ten partial
 * refunds within 60 days, and refuses the same refund twice within ten
 * minutes.
 */
export async function refundBkashPayment(params: {
  creds: BkashCredentials;
  token: string;
  paymentId: string;
  trxId: string;
  amount: number;
  sku: string;
  reason: string;
}): Promise<BkashRefund> {
  return bkashFetch<BkashRefund>(
    `${getBkashHost(params.creds.mode)}${REFUND_PATH}/transaction`,
    {
      headers: authorized(params.creds, params.token),
      body: {
        paymentId: params.paymentId,
        trxId: params.trxId,
        refundAmount: bkashMoney(params.amount),
        sku: params.sku.slice(0, 255) || "refund",
        reason: (params.reason || "Refund").slice(0, 255),
      },
    },
    "refund",
  );
}

/** The refunds on one payment and where each stands (v2 refund status). */
export async function queryBkashRefunds(params: {
  creds: BkashCredentials;
  token: string;
  paymentId: string;
  trxId: string;
}): Promise<BkashRefund[]> {
  const data = await bkashFetch<{
    refundTransactions?: BkashRefund[];
    originalTrxId?: string;
  } & BkashRefund>(
    `${getBkashHost(params.creds.mode)}${REFUND_PATH}/status`,
    {
      headers: authorized(params.creds, params.token),
      body: { paymentId: params.paymentId, trxId: params.trxId },
    },
    "refund status",
  );
  if (Array.isArray(data.refundTransactions)) return data.refundTransactions;
  // An answer naming one refund at its root.
  return data.refundTrxId ? [data] : [];
}

/**
 * What a bKash invoice number was made for. The prefix is how the webhook —
 * which names a payment by our invoice number alone — sends it to the right
 * record. A vendor's platform payment keeps its own reference (`BOOST-…`),
 * which fits bKash's 255 characters as it is.
 */
export type BkashInvoiceKind = "checkout" | "pay_link" | "preorder_balance" | "rider_top_up";

const INVOICE_PREFIX: Record<BkashInvoiceKind, string> = {
  checkout: "bkc",
  pay_link: "bkp",
  preorder_balance: "bkb",
  rider_top_up: "bkr",
};

/** A fresh invoice number for one payment: `<prefix>-<record id>-<ms in base36>`. */
export function buildBkashInvoiceNumber(
  kind: BkashInvoiceKind,
  recordId: unknown,
  now = Date.now(),
): string {
  const id = String(recordId || "").replace(/[^a-zA-Z0-9]/g, "");
  return `${INVOICE_PREFIX[kind]}-${id}-${now.toString(36)}`;
}

/** Which record an invoice number was made for, or undefined for one we did not make. */
export function bkashInvoiceKind(invoice: unknown): BkashInvoiceKind | undefined {
  const prefix = String(invoice || "").slice(0, 4);
  for (const [kind, value] of Object.entries(INVOICE_PREFIX)) {
    if (prefix === `${value}-`) return kind as BkashInvoiceKind;
  }
  return undefined;
}
