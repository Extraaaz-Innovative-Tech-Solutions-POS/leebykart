/**
 * Where an affiliate's payout lands. Split out of `lib/affiliate/settings.ts`
 * (which is `server-only`) because the settings tab is a client component
 * and needs this constant to render its payout-method checkboxes.
 *
 * Bank transfer, store credit, and the affiliate's own account on any of the
 * payment gateways the app has (PayPal first, as it always was). The store
 * pays by hand and records the payout, so a gateway needs no setting up in
 * Payments to be offered here — its checkout gateway only takes money in.
 */
export const AFFILIATE_PAYOUT_METHODS = [
  "bank",
  "paypal",
  "store_credit",
  "stripe",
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
export type AffiliatePayoutMethod = (typeof AFFILIATE_PAYOUT_METHODS)[number];

/** Methods paid to a wallet number rather than a bank account or an email. */
export const AFFILIATE_WALLET_PAYOUT_METHODS = ["bkash", "mtn_momo"] as const;

/**
 * What a store offers until its admin chooses: the three methods there were
 * before the gateways. The gateways stay off: most serve one region, and a
 * store elsewhere would otherwise offer them to every affiliate.
 */
export const DEFAULT_AFFILIATE_PAYOUT_METHODS: readonly AffiliatePayoutMethod[] = ["bank", "paypal", "store_credit"];

export function isWalletPayoutMethod(method: string | null | undefined): boolean {
  return (AFFILIATE_WALLET_PAYOUT_METHODS as readonly string[]).includes(method ?? "");
}

/** Any other gateway: the affiliate names their account on it, a phone number, an email or an ID. */
export type GatewayAccountPayoutMethod = Exclude<
  AffiliatePayoutMethod,
  "bank" | "paypal" | "store_credit" | (typeof AFFILIATE_WALLET_PAYOUT_METHODS)[number]
>;

export function isGatewayAccountPayoutMethod(method: AffiliatePayoutMethod): method is GatewayAccountPayoutMethod {
  return method !== "bank" && method !== "paypal" && method !== "store_credit" && !isWalletPayoutMethod(method);
}
