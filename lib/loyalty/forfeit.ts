import { CustomerProfile } from "@/models/customer-profile.model";
import { issueLoyaltyPoints } from "@/lib/customers/customer";

/**
 * Loyalty points a customer still holds when their profile is deleted.
 *
 * The store owes them until they are spent, and the books carry that as a
 * liability (lib/finance/loyalty-liability.ts). Deleting the profile used to
 * make the points vanish from the shoppers' side and leave the books owing
 * them for ever. They are forfeited first, through the ledger like any other
 * adjustment, so the points come off the books together with the profile — and
 * the history shows where they went.
 *
 * Only what the customer can spend. Points still waiting on an order's return
 * window were never on the books, and an order whose customer is gone has
 * nobody to release them to.
 *
 * Returns the points forfeited; 0 when there was no profile or nothing to take.
 * Safe to run twice: the row is keyed by the profile and the points taken.
 */
export async function forfeitLoyaltyPoints(
  match: { userId?: string; profileId?: string },
  reason = "Account deleted: the points were forfeited",
): Promise<number> {
  const filter = match.profileId ? { _id: match.profileId } : match.userId ? { userId: match.userId } : null;
  if (!filter) return 0;

  const profile = await CustomerProfile.findOne(filter)
    .select("_id loyaltyPoints")
    .lean<{ _id: unknown; loyaltyPoints?: number } | null>();
  const points = Math.floor(Number(profile?.loyaltyPoints) || 0);
  if (!profile || !(points > 0)) return 0;

  await issueLoyaltyPoints({
    profileId: String(profile._id),
    points: -points,
    kind: "adjustment",
    countsTowardTier: false,
    idempotencyKey: `forfeit:${String(profile._id)}:${points}`,
    note: reason,
  });
  return points;
}
