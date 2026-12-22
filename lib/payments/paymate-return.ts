/**
 * The names PayMate's return leg travels under: what the return bridge
 * (`app/api/payments/paymate/return`) passes on, and what the success page
 * reads. Kept free of server imports so the success page can share them.
 *
 * PayMate opens our return URL with its own `status` and `reference`; the
 * reference is ours (the `tran_id` the session was opened with).
 */

export const PAYMATE_RETURN_PATH = "/api/payments/paymate/return";

/** The webhook PayMate is pointed at, under Developers → Webhooks. */
export const PAYMATE_WEBHOOK_PATH = "/api/payments/paymate/webhook";

/** Query names the success page reads after the bridge's redirect. */
export const PAYMATE_RETURN_PARAM = {
  tranId: "paymate_tran_id",
  /** Set instead of the above when the payment did not go through. */
  error: "paymate_error",
} as const;

/**
 * Marks a return to a Pay now page (or a pre-order balance's) from PayMate,
 * beside the bridge's own parameters: each flow its own, so one flow's return
 * is never read as another's.
 */
export const PAYMATE_ORDER_PAY_PARAM = "paymateOrderPay";
export const PAYMATE_BALANCE_PARAM = "paymateBalance";

/** Our own references are ≤30 characters of letters, digits and dashes. */
export const PAYMATE_TRAN_ID_PATTERN = /^[A-Za-z0-9_-]{1,30}$/;

/**
 * A payment link's public code, given the code itself or its checkout URL
 * (`https://payments.paymate.et/pay/<code>`); "" for nothing. Here rather than
 * in lib/payments/paymate.ts so settings code shared with the browser can use it.
 */
export function paymatePaymentLinkCode(value: unknown): string {
  const text = String(value || "").trim();
  const fromUrl = text.match(/\/pay\/([^/?#\s]+)/);
  return (fromUrl ? fromUrl[1] : text).trim();
}
