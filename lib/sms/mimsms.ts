import type { ResolvedMimSmsConfig } from "@/lib/settings/credentials";
import { bangladeshMobile } from "@/lib/sms/phone";
import {
  SMS_MAX_BODY_LENGTH,
  measureSmsText,
  smartEncodeSmsText,
} from "@/lib/sms/sms-text";

/**
 * MiM SMS's send API (v2), spoken directly over `fetch`.
 *
 * One call is all SMS notifications need from MiM: send a text. MiM posts no
 * delivery receipt back, so a MiM text stays at "sent" in the delivery log.
 * The API takes credentials in the JSON body rather than a header, and answers
 * a refusal with HTTP 200 and its own status code, so an answer counts as
 * accepted only when MiM says so in JSON.
 */

const MIMSMS_API_BASE = "https://api.mimsms.com";
const SEND_PATH = "/api/V2/SMS";
/** One send may not hold a cron batch or a request's `after()` hostage. */
const REQUEST_TIMEOUT_MS = 15_000;

export function describeMimSmsError(
  code: string | undefined,
  fallback?: string,
): string {
  const base = fallback?.trim() || "MiM SMS could not send the message.";
  return code ? `${base} (MiM SMS status ${code})` : base;
}

export class MimSmsApiError extends Error {
  /** HTTP status, or 0 when the request never got an answer. */
  readonly status: number;
  /** MiM's own `statusCode` when it sent one. */
  readonly code?: string;
  readonly retryAfterSeconds?: number;

  constructor(params: {
    message: string;
    status: number;
    code?: string;
    retryAfterSeconds?: number;
  }) {
    super(params.message);
    this.name = "MimSmsApiError";
    this.status = params.status;
    this.code = params.code;
    this.retryAfterSeconds = params.retryAfterSeconds;
  }

  /**
   * Whether sending the same request again can never succeed. Throttling,
   * MiM's own outages and an answer that was not MiM's (502) recover by
   * waiting; a refusal — a 4xx, or a 200 whose JSON says no — does not.
   */
  get permanent(): boolean {
    return !(this.status === 0 || this.status === 429 || this.status >= 500);
  }
}

interface MimSmsResponse {
  statusCode?: string | number;
  status?: string;
  trxnId?: string | number;
  responseResult?: string | { message?: string };
}

function isResponseObject(value: unknown): value is MimSmsResponse {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function responseMessage(payload: MimSmsResponse | undefined): string | undefined {
  const result = payload?.responseResult;
  const message = typeof result === "string" ? result : result?.message;
  return typeof message === "string" && message.trim() ? message.trim() : undefined;
}

/**
 * MiM accepted the text: its `statusCode`, when sent, is 200 and its
 * `status`, when sent, says success — and it said at least one of those, or
 * gave the text an id. An empty object says nothing either way.
 */
function isAccepted(payload: MimSmsResponse): boolean {
  const statusCode =
    payload.statusCode !== undefined ? String(payload.statusCode).trim() : undefined;
  const status = typeof payload.status === "string" ? payload.status : undefined;
  if (statusCode !== undefined && statusCode !== "200") return false;
  if (status !== undefined && !status.toLowerCase().includes("success")) return false;
  return (
    statusCode !== undefined ||
    status !== undefined ||
    (payload.trxnId !== undefined && payload.trxnId !== "")
  );
}

/**
 * Send one text through MiM SMS. Resolves with MiM's transaction id once MiM
 * has accepted it — acceptance, not delivery, and MiM reports nothing later.
 *
 * MiM texts Bangladeshi mobiles only; any other number is a permanent
 * failure here, not a reason to try another provider.
 */
export async function sendMimSmsMessage(
  config: ResolvedMimSmsConfig,
  message: { to: string; body: string },
): Promise<{ messageId?: string; segments: number }> {
  const mobile = bangladeshMobile(message.to);
  if (!mobile) {
    throw new MimSmsApiError({
      message: "MiM SMS texts Bangladeshi mobile numbers only (+8801…).",
      status: 400,
    });
  }
  // MiM bills what it is sent, with no SmartEncoded of its own: the swap is
  // made here, so the count below is the count MiM bills.
  const body = smartEncodeSmsText(message.body).slice(0, SMS_MAX_BODY_LENGTH);
  const base = config.baseUrl?.trim().replace(/\/+$/, "") || MIMSMS_API_BASE;

  let response: Response;
  try {
    response = await fetch(`${base}${SEND_PATH}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        apiKey: config.apiKey,
        userName: config.userName,
        senderName: config.senderName,
        // Transactional: the only kind a store notification is.
        transactionType: "T",
        mobileNumber: mobile.msisdn,
        message: body,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    throw new MimSmsApiError({
      message:
        error instanceof Error && error.name === "TimeoutError"
          ? "MiM SMS did not answer in time."
          : `Could not reach MiM SMS: ${error instanceof Error ? error.message : "network error"}`,
      status: 0,
    });
  }

  const parsed: unknown = await response.json().catch(() => undefined);
  const payload = isResponseObject(parsed) ? parsed : undefined;
  const code =
    payload?.statusCode !== undefined && String(payload.statusCode).trim()
      ? String(payload.statusCode).trim()
      : undefined;

  if (!response.ok) {
    const retryAfter = Number(response.headers.get("retry-after"));
    throw new MimSmsApiError({
      message: describeMimSmsError(
        code,
        responseMessage(payload) ||
          (response.status === 401 || response.status === 403
            ? "MiM SMS rejected the user name or API key."
            : `MiM SMS refused the request (HTTP ${response.status}).`),
      ),
      status: response.status,
      code,
      retryAfterSeconds:
        Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
    });
  }
  if (!payload) {
    // Not an answer MiM gives — more often a proxy's page or a wrong
    // SMS_MIMSMS_BASE_URL — so nothing says the text was accepted.
    throw new MimSmsApiError({
      message: "MiM SMS answered without JSON, so the text was not confirmed.",
      status: 502,
    });
  }
  if (!isAccepted(payload)) {
    throw new MimSmsApiError({
      message: describeMimSmsError(
        code,
        responseMessage(payload) || "MiM SMS did not accept the message.",
      ),
      status: response.status,
      code,
    });
  }

  const messageId =
    payload.trxnId !== undefined && String(payload.trxnId).trim()
      ? String(payload.trxnId).trim()
      : undefined;
  return { messageId, segments: measureSmsText(body).segments };
}
