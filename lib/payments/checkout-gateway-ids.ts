/**
 * The online gateways the store can take a payment through, and how each is
 * named to a person. Free of server imports so a settings screen can list
 * them; whether one can take a payment now is `checkout-gateways.ts`'s
 * question.
 */

export const CHECKOUT_GATEWAY_IDS = [
  "stripe",
  "paypal",
  "razorpay",
  "paystack",
  "pesapal",
  "iotec",
  "orange_money",
  "mtn_momo",
  "sslcommerz",
  "bkash",
  "paymate",
] as const;

export type CheckoutGatewayId = (typeof CHECKOUT_GATEWAY_IDS)[number];

/** How each gateway is named to an operator, for messages about it. */
export const CHECKOUT_GATEWAY_LABELS: Record<CheckoutGatewayId, string> = {
  stripe: "Stripe",
  paypal: "PayPal",
  razorpay: "Razorpay",
  paystack: "Paystack",
  pesapal: "Pesapal",
  iotec: "ioTec",
  orange_money: "Orange Money",
  mtn_momo: "MTN MoMo",
  sslcommerz: "SSLCommerz",
  bkash: "bKash",
  paymate: "PayMate",
};
