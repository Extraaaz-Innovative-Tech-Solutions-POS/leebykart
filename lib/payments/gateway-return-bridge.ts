import { NextResponse, type NextRequest } from "next/server";
import { sanitizeReturnPath } from "@/lib/auth/return-path";

/**
 * The browser's way back from a gateway's hosted page, for any gateway that
 * returns the payer with a cross-site form POST or a GET whose query it wrote.
 *
 * The same rule `lib/payments/razorpay-callback.ts` set for Razorpay. A
 * cross-site POST carries none of the store's SameSite=Lax cookies — not the
 * signed-in session, not `cart_session` — so settling there would lose the
 * customer scope, the cart it closes and the account email. The bridge
 * therefore verifies nothing and writes nothing: it answers a 303 to the page
 * the payer started from, carrying only the gateway's identifiers, each held to
 * a pattern. That page calls the gateway's verify route, same-origin and with
 * every cookie, and the IPN or webhook settles the payment on its own if the
 * payer never gets that far.
 *
 * Nothing the gateway posted about the outcome decides anything here except
 * which of the two pages the payer lands on. The verify route reads the
 * gateway's API; the success page without identifiers to verify is never
 * where a failure lands, because that page bare shows a confirmed order.
 */

const SUCCESS_QUERY = "success";
const FAILURE_QUERY = "failure";
/** Which of the gateway's return URLs this was: ours, set when the URL was built. */
const OUTCOME_QUERY = "outcome";

/** The outcomes a return URL can be built for. */
export type GatewayReturnOutcome = "success" | "failed" | "cancelled";

const OUTCOMES: ReadonlySet<string> = new Set(["success", "failed", "cancelled"]);

/** A failure reason, as forwarded: a snake_case token, never the gateway's words. */
const REASON_PATTERN = /^[a-z0-9_]{1,64}$/;
const UNKNOWN_FAILURE_REASON = "payment_failed";

/** One identifier the bridge passes on to the success page. */
export interface GatewayReturnField {
  /** The name the gateway posts (or appends to the query) it under. */
  name: string;
  /** What a real one looks like; anything else is dropped. */
  pattern: RegExp;
  /** The query name the success page reads it by. Defaults to `name`. */
  as?: string;
}

function pathOf(url: URL): string {
  // An origin configured with a trailing slash builds `https://shop//en/...`;
  // a doubled leading slash is protocol-relative and the sanitizer drops it.
  return `${url.pathname.replace(/^\/+/, "/")}${url.search}`;
}

function withParams(path: string, params: Record<string, string>): string {
  // `path` is already a same-origin path; the base only lets URL parse it.
  const url = new URL(path, "http://return.invalid");
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return `${url.pathname}${url.search}`;
}

/**
 * A return URL handed to a gateway: the bridge's path on the success page's
 * origin, with both return targets in its query, which the bridge accepts
 * only as same-origin paths.
 *
 * `outcome` names which of the gateway's URLs this is when it takes one per
 * outcome (SSLCommerz's success, fail and cancel); a gateway that tells the
 * outcome in its own query (bKash's `status`) leaves it out.
 */
export function buildGatewayReturnUrl(params: {
  bridgePath: string;
  /** Where the payer lands after paying; verifies the payment. */
  successUrl: string;
  /** Where the payer lands when the payment did not go through. */
  failureUrl: string;
  outcome?: GatewayReturnOutcome;
}): string {
  const success = new URL(params.successUrl);
  const failure = new URL(params.failureUrl, success);
  const bridge = new URL(params.bridgePath, success.origin);
  bridge.searchParams.set(SUCCESS_QUERY, pathOf(success));
  bridge.searchParams.set(FAILURE_QUERY, pathOf(failure));
  if (params.outcome) bridge.searchParams.set(OUTCOME_QUERY, params.outcome);
  return bridge.toString();
}

/** The outcome a return URL was built for, when it was built with one. */
export function gatewayReturnOutcome(
  query: URLSearchParams,
): GatewayReturnOutcome | undefined {
  const value = query.get(OUTCOME_QUERY);
  return value && OUTCOMES.has(value) ? (value as GatewayReturnOutcome) : undefined;
}

function readField(fields: URLSearchParams, name: string, pattern: RegExp) {
  const value = fields.get(name)?.trim();
  return value && pattern.test(value) ? value : null;
}

/**
 * The same-origin path the bridge redirects the payer to.
 *
 * `query` is the return URL's own query (the targets, and ours to read);
 * `fields` is what the gateway sent. When `succeeded` and every one of
 * `passOn` is present and well-formed, the payer goes to the success page with
 * them. Anything else goes to the failure page with `failureParam` set to a
 * snake_case `failureReason` — never the gateway's description, so a crafted
 * link cannot put words on the store's own pages.
 */
export function resolveGatewayReturnRedirect(input: {
  query: URLSearchParams;
  fields: URLSearchParams;
  succeeded: boolean;
  passOn: readonly GatewayReturnField[];
  failureParam: string;
  failureReason?: string;
}): string {
  const successPath = sanitizeReturnPath(input.query.get(SUCCESS_QUERY));
  const failurePath =
    sanitizeReturnPath(input.query.get(FAILURE_QUERY)) ?? successPath;

  if (input.succeeded && successPath) {
    const passed: Record<string, string> = {};
    let complete = true;
    for (const field of input.passOn) {
      const value = readField(input.fields, field.name, field.pattern);
      if (!value) {
        complete = false;
        break;
      }
      passed[field.as ?? field.name] = value;
    }
    if (complete) return withParams(successPath, passed);
  }

  if (!failurePath) return "/";

  const reason = String(input.failureReason || "").toLowerCase();
  return withParams(failurePath, {
    [input.failureParam]: REASON_PATTERN.test(reason)
      ? reason
      : UNKNOWN_FAILURE_REASON,
  });
}

/**
 * What the gateway sent: the form body of a POST, the query of anything else.
 * An unreadable body is an empty one, which lands as a failure.
 */
export async function readGatewayReturnFields(
  request: NextRequest,
): Promise<URLSearchParams> {
  if (request.method !== "POST") return request.nextUrl.searchParams;
  const fields = new URLSearchParams();
  try {
    const form = await request.formData();
    for (const [key, value] of form) {
      if (typeof value === "string") fields.append(key, value);
    }
  } catch {
    // Treated like a payment that did not go through.
  }
  return fields;
}

/**
 * The 303 itself. Relative on purpose: behind a reverse proxy
 * `request.nextUrl.origin` is the internal host, and the browser resolves this
 * against the public origin it actually came to. 303 turns a POST into a GET.
 */
export function gatewayReturnResponse(location: string): NextResponse {
  return new NextResponse(null, {
    status: 303,
    headers: { Location: location, "Cache-Control": "no-store" },
  });
}
