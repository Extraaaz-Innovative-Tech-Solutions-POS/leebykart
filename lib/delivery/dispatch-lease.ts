import { randomUUID } from "node:crypto";
import { connectDB } from "@/lib/db";
import { DispatchLease } from "@/models/dispatch-lease.model";

/**
 * One dispatch run per branch at a time (Delivery v2 plan §4.2). The serverless
 * host may start several runs together (a trigger from a duty change, one from a
 * finished job, the sweep), and two engines working the same queue would offer a
 * job twice. A run takes the branch's lease with one conditional upsert, so
 * exactly one of them wins; the rest skip, because the winner reads the queue
 * after their trigger fired. A lease that was never released (the host froze the
 * run) is free again once it expires.
 */

/** The `_id` of the lease for runs over every branch, or for jobs with no branch. */
export const GLOBAL_LEASE_KEY = "global";

/** Longer than a run may take (the cron's `maxDuration` is 60 s), short enough to recover from a frozen one. */
export const DISPATCH_LEASE_MS = 55_000;

const SWEEP_CURSOR_ID = "cursor:create-jobs";
/** The cursor outlives many sweeps; when it expires the next sweep simply starts from the beginning. */
const SWEEP_CURSOR_MS = 7 * 24 * 60 * 60 * 1000;

export function leaseKeyFor(branchId?: unknown): string {
  return branchId ? String(branchId) : GLOBAL_LEASE_KEY;
}

/** Takes the lease if nobody holds it. Returns the holder token, or null when another run holds it. */
export async function acquireDispatchLease(
  key: string,
  now: Date = new Date(),
  ttlMs: number = DISPATCH_LEASE_MS,
): Promise<string | null> {
  await connectDB();
  const holder = randomUUID();
  try {
    // Matches only a lease that has expired; a live one matches nothing, so the
    // upsert tries to insert the same `_id` and the unique index refuses it.
    await DispatchLease.updateOne(
      { _id: key, expiresAt: { $lte: now } },
      { $set: { holder, expiresAt: new Date(now.getTime() + ttlMs) } },
      { upsert: true },
    );
    return holder;
  } catch (error) {
    if ((error as { code?: unknown })?.code === 11000) return null;
    throw error;
  }
}

/** Gives the lease back, unless it has already passed to another holder. */
export async function releaseDispatchLease(key: string, holder: string): Promise<void> {
  await connectDB();
  await DispatchLease.deleteOne({ _id: key, holder });
}

/** Runs `work` while holding the branch's lease; `{ skipped: true }` when another run holds it. */
export async function withDispatchLease<T>(
  key: string,
  work: () => Promise<T>,
): Promise<{ skipped: true } | { skipped: false; result: T }> {
  const holder = await acquireDispatchLease(key);
  if (!holder) return { skipped: true };
  try {
    return { skipped: false, result: await work() };
  } finally {
    await releaseDispatchLease(key, holder).catch((error) =>
      console.error("Could not release a dispatch lease", key, error),
    );
  }
}

/** Where the last job-creation sweep stopped: the `_id` of the last order it scanned. */
export async function readSweepCursor(): Promise<string | undefined> {
  await connectDB();
  const row = await DispatchLease.findById(SWEEP_CURSOR_ID).lean<{ holder?: string; expiresAt?: Date } | null>();
  if (!row?.holder || !row.expiresAt || row.expiresAt <= new Date()) return undefined;
  return row.holder;
}

/** Stores the sweep's place; `undefined` clears it, so the next sweep starts again from the oldest order. */
export async function writeSweepCursor(lastOrderId: string | undefined): Promise<void> {
  await connectDB();
  if (!lastOrderId) {
    await DispatchLease.deleteOne({ _id: SWEEP_CURSOR_ID });
    return;
  }
  await DispatchLease.updateOne(
    { _id: SWEEP_CURSOR_ID },
    { $set: { holder: lastOrderId, expiresAt: new Date(Date.now() + SWEEP_CURSOR_MS) } },
    { upsert: true },
  );
}
