/**
 * The names and shapes bKash's return leg travels under: what the callback
 * bridge (`app/api/payments/bkash/callback`) passes on, and what the success
 * page reads. Kept free of server imports so the success page can share them.
 */

export const BKASH_CALLBACK_PATH = "/api/payments/bkash/callback";

/** Query names the success page reads after the bridge's redirect. */
export const BKASH_RETURN_PARAM = {
  paymentId: "bkash_payment_id",
  /** Set instead when the payment did not go through: `failed` or `cancelled`. */
  error: "bkash_error",
} as const;

/** Marks a return from bKash to a Pay now page or a pre-order balance's. */
export const BKASH_ORDER_PAY_PARAM = "bkashOrderPay";
export const BKASH_BALANCE_PARAM = "bkashBalance";

/** bKash's payment ids are letters and digits. */
export const BKASH_PAYMENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
