/**
 * The names and shapes SSLCommerz's return leg travels under: what the return
 * bridge (`app/api/payments/sslcommerz/return`) passes on, and what the success
 * page reads. Kept free of server imports so the success page can share them.
 */

export const SSLCOMMERZ_RETURN_PATH = "/api/payments/sslcommerz/return";

/** Query names the success page reads after the bridge's redirect. */
export const SSLCOMMERZ_RETURN_PARAM = {
  tranId: "sslcommerz_tran_id",
  valId: "sslcommerz_val_id",
  /** Set instead of the two above when the payment did not go through. */
  error: "sslcommerz_error",
} as const;

/**
 * Marks a return to a Pay now page (or a pre-order balance's) from
 * SSLCommerz, beside the bridge's own parameters: each flow its own, so one
 * flow's return is never read as another's.
 */
export const SSLCOMMERZ_ORDER_PAY_PARAM = "sslcommerzOrderPay";
export const SSLCOMMERZ_BALANCE_PARAM = "sslcommerzBalance";

/** Our own `tran_id`s are ≤30 characters of letters, digits and dashes. */
export const SSLCOMMERZ_TRAN_ID_PATTERN = /^[A-Za-z0-9_-]{1,30}$/;
/** SSLCommerz's validation ids are letters and digits. */
export const SSLCOMMERZ_VAL_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
