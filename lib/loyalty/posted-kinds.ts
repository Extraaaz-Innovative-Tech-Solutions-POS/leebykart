/**
 * The loyalty ledger rows that move what shoppers can spend with no sale behind
 * them, and so are posted to the finance ledger on their own
 * (`postLoyaltyPointsEvent`): an order's reward released, a referral reward, a
 * manual gift or correction, a refund taking points back (or the gateway
 * rejecting it and putting them back), and points that expire.
 *
 * Spending points is the sale's to post, and points put back with a refund are
 * the refund's. Free of `server-only` and of any import: both the loyalty ledger
 * (which notes the rows a transaction wrote) and the finance posting (which
 * reads them) need the same list.
 */
export const LOYALTY_POSTED_KINDS = [
  "order_release",
  "order_reverse",
  "referral",
  "adjustment",
  "expiry",
] as const;

export function isLoyaltyPostedKind(kind: string): boolean {
  return (LOYALTY_POSTED_KINDS as readonly string[]).includes(kind);
}
