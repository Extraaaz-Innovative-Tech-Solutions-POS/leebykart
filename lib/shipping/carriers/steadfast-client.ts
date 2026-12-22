import {
  CARRIER_ERROR_CODES,
  CarrierError,
  classifyHttpStatus,
  parseRetryAfter,
} from "./errors";

/**
 * Minimal Steadfast (Packzy) transport.
 *
 * Steadfast authenticates every call with a static key pair in two headers,
 * so there is no login and nothing to cache. It also has one environment: the
 * same base URL serves every account, and a booking made through it is a real
 * consignment a rider will come for.
 *
 * Two quirks shape the error handling. A refusal can arrive as HTTP 200 with a
 * `status` field in the body saying otherwise, so the body's status is read as
 * well as the response's. And the API names a consignment three ways —
 * `consignment_id`, `tracking_code` and the `invoice` we supplied — which is
 * why there are three status lookups.
 */

const STEADFAST_BASE_URL = "https://portal.packzy.com/api/v1";

const REQUEST_TIMEOUT_MS = 25_000;

interface SteadfastAuth {
  apiKey: string;
  secretKey: string;
}

export interface SteadfastCreateOrderPayload {
  /** Ours, and unique per booking: Steadfast refuses a repeated invoice. */
  invoice: string;
  recipient_name: string;
  /** 11-digit local form, 01XXXXXXXXX. */
  recipient_phone: string;
  /** Free text; Steadfast routes by it and truncates past 250 characters. */
  recipient_address: string;
  /** BDT, every charge included. 0 for a prepaid parcel. */
  cod_amount: number;
  note?: string;
  item_description?: string;
  total_lot?: number;
  /** 0 home delivery, 1 point (hub) delivery. */
  delivery_type: 0 | 1;
}

interface SteadfastConsignment {
  consignment_id?: number | string;
  invoice?: string;
  tracking_code?: string;
  status?: string;
}

interface SteadfastCreateOrderResult {
  status?: number;
  message?: string;
  consignment?: SteadfastConsignment;
}

interface SteadfastStatusResult {
  status?: number;
  delivery_status?: string;
  /**
   * Not documented on the status lookups, which promise `delivery_status`
   * alone. Read when present, so a lookup that does carry the handles can
   * recover a booking whose create response was lost.
   */
  consignment_id?: number | string;
  tracking_code?: string;
  consignment?: SteadfastConsignment;
}

async function steadfastFetch(params: {
  method: "GET" | "POST";
  path: string;
  auth: SteadfastAuth;
  body?: unknown;
}): Promise<unknown> {
  const url = `${STEADFAST_BASE_URL}${params.path.startsWith("/") ? "" : "/"}${params.path}`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: params.method,
      headers: {
        "Api-Key": params.auth.apiKey,
        "Secret-Key": params.auth.secretKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: params.body === undefined ? undefined : JSON.stringify(params.body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (error) {
    throw new CarrierError({
      provider: "steadfast",
      code: CARRIER_ERROR_CODES.PROVIDER_ERROR,
      message:
        error instanceof Error ? error.message : "Could not reach Steadfast",
      permanent: false,
    });
  }

  const text = await response.text();
  let payload: unknown = undefined;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = undefined;
    }
  }

  const body = payload as
    | { status?: unknown; message?: unknown; errors?: unknown; error?: unknown }
    | undefined;
  // The body's own status overrides a 200: Steadfast answers some refusals —
  // a repeated invoice, a malformed phone — that way.
  const bodyStatus =
    typeof body?.status === "number" && body.status >= 400
      ? body.status
      : undefined;
  const status = !response.ok ? response.status : bodyStatus;

  if (status !== undefined) {
    const failure = classifyHttpStatus(
      status,
      parseRetryAfter(response.headers.get("retry-after")),
    );
    const detail =
      (typeof body?.message === "string" && body.message) ||
      (body?.errors ? JSON.stringify(body.errors).slice(0, 300) : undefined) ||
      (typeof body?.error === "string" && body.error) ||
      text.slice(0, 300) ||
      `Steadfast returned ${status}`;
    throw new CarrierError({
      provider: "steadfast",
      code: failure.errorCode || CARRIER_ERROR_CODES.PROVIDER_ERROR,
      message: detail,
      permanent: failure.permanent,
      authFailure: failure.authFailure,
      retryAfterSeconds: failure.retryAfterSeconds,
      status,
    });
  }

  if (payload === undefined) {
    // A 200 that is not JSON is a proxy or maintenance page, not an answer.
    // Treated as an outage, never as a success.
    throw new CarrierError({
      provider: "steadfast",
      code: CARRIER_ERROR_CODES.PROVIDER_ERROR,
      message: `Steadfast returned an unreadable response (HTTP ${response.status})`,
      permanent: false,
    });
  }

  return payload;
}

export async function steadfastCreateOrder(params: {
  auth: SteadfastAuth;
  payload: SteadfastCreateOrderPayload;
}): Promise<SteadfastCreateOrderResult> {
  return (await steadfastFetch({
    method: "POST",
    path: "/create_order",
    auth: params.auth,
    body: params.payload,
  })) as SteadfastCreateOrderResult;
}

export async function steadfastStatusByConsignmentId(params: {
  auth: SteadfastAuth;
  consignmentId: string;
}): Promise<SteadfastStatusResult> {
  return (await steadfastFetch({
    method: "GET",
    path: `/status_by_cid/${encodeURIComponent(params.consignmentId)}`,
    auth: params.auth,
  })) as SteadfastStatusResult;
}

export async function steadfastStatusByInvoice(params: {
  auth: SteadfastAuth;
  invoice: string;
}): Promise<SteadfastStatusResult> {
  return (await steadfastFetch({
    method: "GET",
    path: `/status_by_invoice/${encodeURIComponent(params.invoice)}`,
    auth: params.auth,
  })) as SteadfastStatusResult;
}

export async function steadfastStatusByTrackingCode(params: {
  auth: SteadfastAuth;
  trackingCode: string;
}): Promise<SteadfastStatusResult> {
  return (await steadfastFetch({
    method: "GET",
    path: `/status_by_trackingcode/${encodeURIComponent(params.trackingCode)}`,
    auth: params.auth,
  })) as SteadfastStatusResult;
}

export async function steadfastBalance(params: {
  auth: SteadfastAuth;
}): Promise<{ current_balance?: number | string }> {
  return (await steadfastFetch({
    method: "GET",
    path: "/get_balance",
    auth: params.auth,
  })) as { current_balance?: number | string };
}
