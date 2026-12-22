import type { ClientSession } from "mongoose";
import { RiderWallet } from "@/models/rider-wallet.model";
import { RiderWalletEntry, type RiderWalletEntryType } from "@/models/rider-wallet-entry.model";

/**
 * Writes one append-only wallet entry and applies its deltas to the cached
 * balances (module spec §8), in the caller's own Mongo session — the
 * delivery-pay path runs this inside `runFinanceOperation`'s transaction
 * (lib/finance/transaction.ts `financeSession()`), the cash-handover path
 * inside `lib/db-transaction.ts`'s plain `runTransaction`. Either way the
 * entry and the balance move together or not at all, except in a demo that
 * runs without transactions (MONGODB_RIDER_WITHOUT_TRANSACTIONS), where there
 * is no session and they are written one after the other.
 *
 * Idempotent on `key` (the same convention as `LedgerEntry.key`): a retry
 * that collides with the unique index is reported as already-done rather
 * than thrown, so a caller can safely call this again after an uncertain
 * outcome without crediting twice.
 */
export interface WalletEntryInput {
  riderId: unknown;
  type: RiderWalletEntryType;
  amount: number;
  currency: string;
  earningsDelta: number;
  cashHeldDelta: number;
  /** Which finance book the earnings belong to; required when `earningsDelta` is not 0. */
  book?: "own" | "marketplace";
  jobId?: unknown;
  orderId?: unknown;
  handoverId?: unknown;
  payoutId?: unknown;
  topUpId?: unknown;
  plan?: { id?: string; version?: string; breakdown?: { fixed: number; commission: number; distance: number } };
  note?: string;
  recordedBy?: unknown;
  key: string;
}

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === 11000;
}

export async function recordWalletEntry(
  input: WalletEntryInput,
  session: ClientSession | undefined,
): Promise<{ created: boolean; entryId?: string }> {
  if (input.amount <= 0) return { created: false };

  await RiderWallet.findOneAndUpdate(
    { riderId: input.riderId },
    {
      $setOnInsert: {
        earnings: 0,
        earningsByBook: { own: 0, marketplace: 0 },
        cashHeld: 0,
        currency: input.currency,
      },
    },
    { upsert: true, session },
  );

  let entryId: string | undefined;
  try {
    const [entry] = await RiderWalletEntry.create(
      [
        {
          riderId: input.riderId,
          type: input.type,
          amount: input.amount,
          currency: input.currency,
          earningsDelta: input.earningsDelta,
          cashHeldDelta: input.cashHeldDelta,
          book: input.earningsDelta !== 0 ? input.book ?? "own" : undefined,
          jobId: input.jobId,
          orderId: input.orderId,
          handoverId: input.handoverId,
          payoutId: input.payoutId,
          topUpId: input.topUpId,
          plan: input.plan,
          note: input.note,
          recordedBy: input.recordedBy,
          key: input.key,
        },
      ],
      { session },
    );
    entryId = String(entry._id);
  } catch (error) {
    if (isDuplicateKeyError(error)) return { created: false };
    throw error;
  }

  await RiderWallet.updateOne(
    { riderId: input.riderId },
    {
      $inc: {
        earnings: input.earningsDelta,
        ...(input.earningsDelta !== 0 ? { [`earningsByBook.${input.book ?? "own"}`]: input.earningsDelta } : {}),
        cashHeld: input.cashHeldDelta,
      },
      $set: { currency: input.currency },
    },
    { session },
  );
  return { created: true, entryId };
}

export interface RiderWalletView {
  riderId: string;
  earnings: number;
  /** `earnings` by finance book; their sum is `earnings`. */
  earningsByBook: { own: number; marketplace: number };
  cashHeld: number;
  currency: string | null;
}

export async function getRiderWallet(riderId: unknown): Promise<RiderWalletView> {
  const wallet = await RiderWallet.findOne({ riderId }).lean<{
    earnings: number;
    earningsByBook?: { own?: number; marketplace?: number };
    cashHeld: number;
    currency: string;
  } | null>();
  const earnings = wallet?.earnings ?? 0;
  const own = wallet?.earningsByBook?.own;
  const marketplace = wallet?.earningsByBook?.marketplace;
  return {
    riderId: String(riderId),
    earnings,
    // A wallet from before earnings were split by book holds all of it in the store's own.
    earningsByBook:
      own === undefined && marketplace === undefined
        ? { own: earnings, marketplace: 0 }
        : { own: own ?? 0, marketplace: marketplace ?? 0 },
    cashHeld: wallet?.cashHeld ?? 0,
    currency: wallet?.currency ?? null,
  };
}
