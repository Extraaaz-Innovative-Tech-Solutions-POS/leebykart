/**
 * The marks a Pay now page reads on the payer's way back from Razorpay,
 * Paystack and Pesapal — each gateway its own, so one gateway's return is
 * never read as another's, nor a checkout's as a pay link's. Kept free of
 * server imports so the pay card can share them.
 *
 * What each gateway adds beside the mark is its own: Razorpay's three fields
 * through the callback bridge (lib/payments/razorpay-callback.ts), Paystack's
 * `reference`, Pesapal's `OrderTrackingId` and `OrderMerchantReference`.
 */

export const RAZORPAY_ORDER_PAY_PARAM = "razorpayOrderPay";
export const PAYSTACK_ORDER_PAY_PARAM = "paystackOrderPay";
export const PESAPAL_ORDER_PAY_PARAM = "pesapalOrderPay";

/**
 * The query names Pesapal adds to the callback URL, and ours: the callback
 * carries our reference itself, as the checkout's does.
 */
export const PESAPAL_RETURN_PARAM = {
  orderTrackingId: "OrderTrackingId",
  merchantReference: "OrderMerchantReference",
  notificationType: "OrderNotificationType",
  ourReference: "pesapal_reference",
} as const;

/** The query names Paystack adds to the callback URL, and ours. */
export const PAYSTACK_RETURN_PARAM = {
  reference: "reference",
  trxref: "trxref",
  ourReference: "paystack_reference",
} as const;
