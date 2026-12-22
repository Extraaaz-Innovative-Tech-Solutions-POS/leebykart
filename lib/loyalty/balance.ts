import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { Types, type ClientSession } from "mongoose";
import { connectDB, mongoose } from "@/lib/db";
import { processSingleton } from "@/lib/process-singleton";
import { isLoyaltyPostedKind } from "@/lib/loyalty/posted-kinds";
import { CustomerProfile, LoyaltyTransaction, getSettingsLean } from "@/models";
import type { LoyaltyTransactionKind } from "@/models";
import type { LoyaltyLotSource } from "@/models/loyalty-lot.model";
import type { BucketDeltas } from "@/lib/loyalty/deltas";
import { loyaltyExpiryPolicy, lotExpiresAt } from "@/lib/loyalty/expiry-rules";
import {
  DEFAULT_LOYALTY_TIER_RULES,
  loyaltyTierRules,
  tierFieldsStage,
  tierSwitchExpression,
  type LoyaltyTierRules,
} from "@/lib/loyalty/tier-rules";
import {
  createLot,
  heldLotSummary,
  returnToLots,
  spendLots,
  type LotTaken,
} from "@/lib/loyalty/lots";

/**
 * Moving points: the one place that changes a profile's balances, writes the
 * ledger row that says why, and keeps the lots in step.
 *
 * Every movement is a row with its figures written on it (`bucketDeltasOf`
 * reads them back), keyed so that a retry writes nothing twice. The profile's
 * `loyaltyPoints` is a cache of what its lots hold; the lots are the truth.
 *
 * Points owed (`loyaltyDebt`) are what a refund could not take back because the
 * customer had already spent them. A grant pays that off before it reaches the
 * balance.
 */

function isTransactionUnsupported(error: unknown): boolean {
  return (
    error instanceof Error &&
    /Transaction numbers are only allowed on a replica set member or mongos/i.test(
      error.message,
    )
  );
}

/**
 * The ledger rows the running transaction has written that the finance ledger
 * posts on their own (`LOYALTY_POSTED_KINDS`). One set per process, whichever
 * copy of this module the bundler made: the row is written by a function in one
 * copy and collected by the transaction wrapper in another.
 */
const movedRows = processSingleton("loyalty:moved-rows", () => new AsyncLocalStorage<Set<string>>());

/**
 * Post, once the transaction has committed, what points it moved. A row that did
 * not commit is simply not found, and one whose posting fails is found again by
 * the finance sweep.
 */
function postMovedRows(keys: ReadonlySet<string>): void {
  if (keys.size === 0) return;
  void import("@/lib/finance/post-events")
    .then((events) => events.postLoyaltyPointsRowsSafely([...keys]))
    .catch((error) => console.error("Failed to post loyalty points to the ledger:", error));
}

export async function withLoyaltyTransaction<T>(
  work: (session: ClientSession | null) => Promise<T>,
): Promise<T> {
  // A credit hold and its points must commit together. Join the caller's
  // money transaction and post its loyalty rows only after that commit.
  const { financeSession, afterFinanceCommit } = await import("@/lib/finance/transaction");
  const enclosing = financeSession();
  if (enclosing) {
    return withEnclosedLoyaltyWrites(() => work(enclosing), afterFinanceCommit);
  }
  const moved = new Set<string>();
  const result = await movedRows.run(moved, () => runLoyaltyTransaction(work));
  postMovedRows(moved);
  return result;
}

/**
 * Run `work` inside a transaction the CALLER owns, and have the finance ledger
 * post the points it moved once that transaction has committed.
 *
 * `afterCommit` is the caller's way of running something after its commit
 * (`afterFinanceCommit`); it answers false when there is no commit to wait for,
 * and the rows are then left to the finance sweep, as they were before.
 */
export async function withEnclosedLoyaltyWrites<T>(
  work: () => Promise<T>,
  afterCommit: (post: () => Promise<void>) => boolean,
): Promise<T> {
  const moved = new Set<string>();
  const result = await movedRows.run(moved, work);
  if (moved.size > 0) afterCommit(async () => postMovedRows(moved));
  return result;
}

async function runLoyaltyTransaction<T>(
  work: (session: ClientSession | null) => Promise<T>,
): Promise<T> {
  await connectDB();
  const session = await mongoose.startSession();

  try {
    let result!: T;
    try {
      await session.withTransaction(async () => {
        result = await work(session);
      });
      return result;
    } catch (error) {
      // Local MongoDB instances commonly run without a replica set. The
      // guarded Order.updateOne claim below remains idempotent in that mode;
      // use it rather than dropping points for an otherwise successful payment.
      //
      // What this mode gives up is atomicity, and only in one direction: the
      // claim is written BEFORE the profile, so a failure between the two
      // leaves an order marked as awarded whose points never reached the
      // customer. That is the safe half of the trade — the reverse ordering
      // would double-credit on retry, which no later run could detect. The
      // stranded credit is recoverable: `scripts/backfill-loyalty-points.ts`
      // rebuilds profiles from the orders and restores it. On a replica set
      // (any production deployment) neither case arises.
      if (!isTransactionUnsupported(error)) throw error;
      return work(null);
    }
  } finally {
    await session.endSession();
  }
}

function isDuplicateKeyError(error: unknown): boolean {
  return (error as { code?: number } | null)?.code === 11000;
}

/** `-n` without the negative zero `-0` is for 0, which a ledger row must not store. */
export const negative = (n: number) => (n === 0 ? 0 : -n);

/** `$max(0, field + delta)`: a balance never goes below nothing. */
const moved = (field: string, delta: number) => ({
  $max: [0, { $add: [{ $ifNull: [`$${field}`, 0] }, delta] }],
});

/**
 * The store's tier rules as they stand. Read once per request (the settings
 * reader is cached), so a run of movements does not reread them.
 */
export async function currentTierRules(): Promise<LoyaltyTierRules> {
  try {
    const settings = await getSettingsLean();
    return loyaltyTierRules(settings?.orders);
  } catch {
    // A balance must still move when settings cannot be read; the tier is
    // re-derived by the next sweep.
    return DEFAULT_LOYALTY_TIER_RULES;
  }
}

/**
 * When points granted now end, by the store's rule: undefined while expiry is
 * off, which is a lot that never ends.
 */
export async function currentLotExpiry(grantedAt: Date = new Date()): Promise<Date | undefined> {
  try {
    const settings = await getSettingsLean();
    return lotExpiresAt(loyaltyExpiryPolicy(settings?.orders), grantedAt);
  } catch {
    return undefined;
  }
}

/**
 * The update that applies a row's figures to the profile, as a pipeline so a
 * balance change and the tier it implies land in one write — concurrent
 * payments never leave a stale tier behind.
 *
 * The tier comes from `tierPoints`, the points earned within the tier window.
 * A profile written before the window existed has none yet, and reads as its
 * lifetime points until a recompute sets it (`recomputeTierPoints`).
 */
export function bucketPipeline(
  deltas: Partial<BucketDeltas>,
  rules: LoyaltyTierRules = DEFAULT_LOYALTY_TIER_RULES,
) {
  const set: Record<string, unknown> = { lastActiveAt: "$$NOW" };
  if (deltas.pending) set.pendingLoyaltyPoints = moved("pendingLoyaltyPoints", deltas.pending);
  if (deltas.available) set.loyaltyPoints = moved("loyaltyPoints", deltas.available);
  if (deltas.tier) {
    set.lifetimePoints = moved("lifetimePoints", deltas.tier);
    // Not held at nothing: the window is a sum of rows, and a refund of points
    // earned before the window is a row inside it. Clamped on the way in, the
    // next grant would count for more than it earned.
    set.tierPoints = {
      $add: [{ $ifNull: ["$tierPoints", { $ifNull: ["$lifetimePoints", 0] }] }, deltas.tier],
    };
  }
  if (deltas.debt) set.loyaltyDebt = moved("loyaltyDebt", deltas.debt);
  return [
    { $set: set },
    ...(deltas.tier
      ? [{ $set: tierFieldsStage(tierSwitchExpression(rules, "$tierPoints")) }]
      : []),
  ];
}

export async function applyBucketDeltas(
  profileId: Types.ObjectId,
  deltas: Partial<BucketDeltas>,
  session: ClientSession | null,
): Promise<void> {
  if (!deltas.pending && !deltas.available && !deltas.tier && !deltas.debt) return;
  const rules = deltas.tier ? await currentTierRules() : DEFAULT_LOYALTY_TIER_RULES;
  await CustomerProfile.updateOne({ _id: profileId }, bucketPipeline(deltas, rules), {
    updatePipeline: true,
    session: session ?? undefined,
  });
}

/** A LoyaltyTransaction row, claimed once on `idempotencyKey`. `false` = already written. */
export async function writeLedgerRow(params: {
  customerProfileId: Types.ObjectId;
  kind: LoyaltyTransactionKind;
  points: number;
  state: "pending" | "available";
  countsTowardTier: boolean;
  deltas?: Partial<BucketDeltas>;
  lots?: LotTaken[];
  orderId?: Types.ObjectId;
  referralId?: Types.ObjectId;
  actorId?: Types.ObjectId;
  idempotencyKey: string;
  note?: string;
  session: ClientSession | null;
}): Promise<boolean> {
  // Looked up before the write rather than caught after it. Inside a
  // transaction a duplicate-key error does not merely fail the insert: it
  // aborts the whole transaction, so the commit that follows is refused (code
  // 251) after the driver has retried it for two minutes — and the points the
  // caller meant to move never move. Only a write outside a transaction can
  // safely read a duplicate as "already written".
  const written = await LoyaltyTransaction.exists({
    idempotencyKey: params.idempotencyKey,
  }).session(params.session ?? null);
  if (written) return false;
  try {
    await LoyaltyTransaction.create(
      [
        {
          customerProfileId: params.customerProfileId,
          kind: params.kind,
          points: params.points,
          state: params.state,
          countsTowardTier: params.countsTowardTier,
          pendingDelta: params.deltas?.pending ?? 0,
          availableDelta: params.deltas?.available ?? 0,
          tierDelta: params.deltas?.tier ?? 0,
          debtDelta: params.deltas?.debt ?? 0,
          lots: params.lots?.length ? params.lots : undefined,
          orderId: params.orderId,
          referralId: params.referralId,
          actorId: params.actorId,
          note: params.note,
          idempotencyKey: params.idempotencyKey,
        },
      ],
      { session: params.session ?? undefined },
    );
    // For the finance ledger, once the transaction that wrote it commits.
    if (isLoyaltyPostedKind(params.kind)) movedRows.getStore()?.add(params.idempotencyKey);
    return true;
  } catch (error) {
    if (!params.session && isDuplicateKeyError(error)) return false;
    throw error;
  }
}

/**
 * One lot under a balance that had none. Keyed by the gap and the lots already
 * there, so a run that stopped halfway finds its own work and a later gap makes
 * a new lot. The balance does not move: the lot only gives it something to be
 * spent from.
 */
export async function openLotUnderBalance(
  profileId: Types.ObjectId,
  points: number,
  lotCount: number,
  session: ClientSession | null,
): Promise<void> {
  const key = `opening:${String(profileId)}:${points}:${lotCount}`;
  const { lot } = await createLot({
    profileId,
    points,
    source: "opening",
    idempotencyKey: `lot:${key}`,
    session,
  });
  await writeLedgerRow({
    customerProfileId: profileId,
    kind: "opening",
    points,
    state: "available",
    countsTowardTier: false,
    deltas: {},
    lots: [{ lotId: lot._id, points }],
    note: "Lots introduced under a balance the customer already held",
    idempotencyKey: key,
    session,
  });
}

/**
 * Make sure what the profile's lots hold is at least what its balance says.
 *
 * A balance earned before lots existed has none behind it, and a clawback taken
 * from no lots would owe points the customer in fact holds. So the first time
 * such a balance is touched it gets its opening lot — the same one
 * `pnpm loyalty:lots` gives every balance at once, under the same key. Returns
 * the points the new lot holds, 0 when the lots already cover the balance.
 */
export async function ensureLotsCoverBalance(
  profileId: Types.ObjectId,
  session: ClientSession | null,
): Promise<number> {
  const profile = await CustomerProfile.findById(profileId)
    .select("loyaltyPoints")
    .session(session)
    .lean<{ loyaltyPoints?: number } | null>();
  const balance = Math.max(0, Math.floor(profile?.loyaltyPoints ?? 0));
  if (balance === 0) return 0;
  // Lots that ran past their end date still sit in the cache until the sweep
  // takes them off: they back it, and are not a gap to open a lot for.
  const held = await heldLotSummary(profileId, { session });
  const gap = balance - held.points;
  if (gap <= 0) return 0;
  await openLotUnderBalance(profileId, gap, held.lots, session);
  return gap;
}

/**
 * Points that wait for their order's hold, moved up or down. No lot: pending
 * points are not spendable and belong to the order until it releases them.
 */
export async function adjustPending(params: {
  profileId: Types.ObjectId;
  /** Signed: positive when an order is paid, negative when a refund takes some back. */
  points: number;
  kind: Extract<LoyaltyTransactionKind, "order_pending" | "order_reverse">;
  orderId: Types.ObjectId;
  idempotencyKey: string;
  session: ClientSession | null;
}): Promise<boolean> {
  const deltas = { pending: params.points };
  const applied = await writeLedgerRow({
    customerProfileId: params.profileId,
    kind: params.kind,
    points: params.points,
    state: "pending",
    countsTowardTier: false,
    deltas,
    orderId: params.orderId,
    idempotencyKey: params.idempotencyKey,
    session: params.session,
  });
  if (applied) await applyBucketDeltas(params.profileId, deltas, params.session);
  return applied;
}

/**
 * Make points available: a lot, less whatever the customer still owes.
 *
 * What the row is worth (`points`) is what counts toward the tier; what reaches
 * the balance is that less the debt it paid off. `pendingDebit` is the pending
 * points a release moves out in the same row.
 */
export async function grantPoints(params: {
  profileId: Types.ObjectId;
  points: number;
  kind: Extract<LoyaltyTransactionKind, "order_release" | "order_reverse" | "referral" | "adjustment">;
  source: LoyaltyLotSource;
  countsTowardTier: boolean;
  pendingDebit?: number;
  orderId?: Types.ObjectId;
  referralId?: Types.ObjectId;
  actorId?: Types.ObjectId;
  note?: string;
  idempotencyKey: string;
  /**
   * When the lot ends. Left out, it follows the store's expiry rule from now;
   * `null` is a lot that never ends.
   */
  expiresAt?: Date | null;
  session: ClientSession | null;
}): Promise<{ applied: boolean; lotPoints: number; repaid: number }> {
  const points = Math.floor(Number(params.points) || 0);
  if (!(points > 0)) return { applied: false, lotPoints: 0, repaid: 0 };

  const written = await LoyaltyTransaction.exists({
    idempotencyKey: params.idempotencyKey,
  }).session(params.session ?? null);
  if (written) return { applied: false, lotPoints: 0, repaid: 0 };

  const profile = await CustomerProfile.findById(params.profileId)
    .select("loyaltyDebt")
    .session(params.session ?? null)
    .lean<{ loyaltyDebt?: number } | null>();
  const debt = Math.max(0, Math.floor(profile?.loyaltyDebt ?? 0));
  const repaid = Math.min(debt, points);
  const lotPoints = points - repaid;

  let lots: LotTaken[] | undefined;
  if (lotPoints > 0) {
    const { lot } = await createLot({
      profileId: params.profileId,
      points: lotPoints,
      source: params.source,
      orderId: params.orderId,
      referralId: params.referralId,
      expiresAt: params.expiresAt === undefined ? await currentLotExpiry() : params.expiresAt,
      idempotencyKey: `lot:${params.idempotencyKey}`,
      session: params.session,
    });
    lots = [{ lotId: lot._id, points: lotPoints }];
  }

  const deltas: Partial<BucketDeltas> = {
    pending: negative(params.pendingDebit ?? 0),
    available: lotPoints,
    tier: params.countsTowardTier ? points : 0,
    debt: negative(repaid),
  };
  const applied = await writeLedgerRow({
    customerProfileId: params.profileId,
    kind: params.kind,
    points,
    state: "available",
    countsTowardTier: params.countsTowardTier,
    deltas,
    lots,
    orderId: params.orderId,
    referralId: params.referralId,
    actorId: params.actorId,
    note: params.note,
    idempotencyKey: params.idempotencyKey,
    session: params.session,
  });
  if (applied) await applyBucketDeltas(params.profileId, deltas, params.session);
  return { applied, lotPoints, repaid };
}

/**
 * Take points back from what the customer can spend. Taken from their lots,
 * soonest to expire first; what the lots cannot cover — the points were spent
 * already — becomes debt, paid off by the next points they are given. Never a
 * silent shortfall and never a balance below nothing.
 */
export async function clawbackPoints(params: {
  profileId: Types.ObjectId;
  /** Positive: how many points to take. */
  points: number;
  kind: Extract<LoyaltyTransactionKind, "order_reverse" | "referral" | "adjustment">;
  countsTowardTier: boolean;
  orderId?: Types.ObjectId;
  referralId?: Types.ObjectId;
  actorId?: Types.ObjectId;
  note?: string;
  idempotencyKey: string;
  session: ClientSession | null;
}): Promise<{ applied: boolean; taken: number; debt: number }> {
  const points = Math.floor(Number(params.points) || 0);
  if (!(points > 0)) return { applied: false, taken: 0, debt: 0 };

  const written = await LoyaltyTransaction.exists({
    idempotencyKey: params.idempotencyKey,
  }).session(params.session ?? null);
  if (written) return { applied: false, taken: 0, debt: 0 };

  await ensureLotsCoverBalance(params.profileId, params.session);
  const { taken, short } = await spendLots({
    profileId: params.profileId,
    points,
    session: params.session,
  });
  const takenPoints = points - short;
  const deltas: Partial<BucketDeltas> = {
    available: negative(takenPoints),
    debt: short,
    tier: params.countsTowardTier ? negative(points) : 0,
  };

  let applied = false;
  try {
    applied = await writeLedgerRow({
      customerProfileId: params.profileId,
      kind: params.kind,
      points: -points,
      state: "available",
      countsTowardTier: params.countsTowardTier,
      deltas,
      lots: taken,
      orderId: params.orderId,
      referralId: params.referralId,
      actorId: params.actorId,
      note: params.note,
      idempotencyKey: params.idempotencyKey,
      session: params.session,
    });
  } catch (error) {
    await returnToLots(taken, params.session);
    throw error;
  }
  if (!applied) {
    // The same clawback written at once by another caller: its row stands, and
    // what this one took goes back.
    await returnToLots(taken, params.session);
    return { applied: false, taken: 0, debt: 0 };
  }
  await applyBucketDeltas(params.profileId, deltas, params.session);
  return { applied: true, taken: takenPoints, debt: short };
}
