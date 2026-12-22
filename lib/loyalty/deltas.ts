/**
 * What a ledger row did to a profile's balances, with no database in sight.
 *
 * Rows written since the figures were recorded carry them (`pendingDelta`,
 * `availableDelta`, `tierDelta`, `debtDelta`). Older rows say only their `kind`,
 * `state` and signed `points`, and what they did follows from those — a release
 * moved points out of pending and into available in a single row, which is why
 * summing `points` over the ledger was never a balance. This is the one place
 * that reads both, so a replay of the ledger and a check against the profile
 * read every row the same way.
 */

export interface BucketDeltas {
  /** Points waiting for their order's hold. */
  pending: number;
  /** Points the customer can spend: what the live lots hold. */
  available: number;
  /** Points that decide the tier. */
  tier: number;
  /** Points the customer owes. */
  debt: number;
}

export interface LedgerRowLike {
  kind: string;
  points: number;
  state?: string | null;
  countsTowardTier?: boolean | null;
  pendingDelta?: number | null;
  availableDelta?: number | null;
  tierDelta?: number | null;
  debtDelta?: number | null;
}

const num = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0);

export function bucketDeltasOf(row: LedgerRowLike): BucketDeltas {
  const recorded = [row.pendingDelta, row.availableDelta, row.tierDelta, row.debtDelta].some(
    (value) => value !== undefined && value !== null,
  );
  if (recorded) {
    return {
      pending: num(row.pendingDelta),
      available: num(row.availableDelta),
      tier: num(row.tierDelta),
      debt: num(row.debtDelta),
    };
  }

  const points = num(row.points);
  const tier = row.countsTowardTier ? points : 0;
  switch (row.kind) {
    case "order_pending":
      return { pending: points, available: 0, tier: 0, debt: 0 };
    case "order_release":
      return { pending: -points, available: points, tier, debt: 0 };
    case "order_reverse":
      return row.state === "pending"
        ? { pending: points, available: 0, tier: 0, debt: 0 }
        : { pending: 0, available: points, tier, debt: 0 };
    case "referral":
    case "adjustment":
      return { pending: 0, available: points, tier, debt: 0 };
    default:
      // "opening" and anything added later that moves nothing.
      return { pending: 0, available: 0, tier: 0, debt: 0 };
  }
}
