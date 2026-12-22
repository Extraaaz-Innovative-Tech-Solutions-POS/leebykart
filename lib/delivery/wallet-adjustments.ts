import { ValidationError } from "@/lib/api/errors";
import { audit, type AuditContext } from "@/lib/audit";
import { connectDB } from "@/lib/db";
import { LEDGER_BOOK } from "@/lib/finance/accounts";
import { runFinanceOperation } from "@/lib/finance/operations";
import { riderWalletEntryPostings } from "@/lib/finance/postings";
import { quantizeToCurrency } from "@/lib/intl/money";
import { RiderWallet } from "@/models/rider-wallet.model";
import { RIDER_WALLET_ENTRY_TYPE } from "@/models/rider-wallet-entry.model";
import { getSettings } from "@/models/settings.model";
import { User } from "@/models/user.model";
import { requireFinanceSession } from "./finance-session";
import { allocateAcrossBooks } from "./payouts";
import { recordWalletEntry } from "./wallet";

/**
 * What a manager who can pay riders does to a wallet by hand (module spec §8,
 * §19): add a bonus, take a deduction, write off cash a rider never handed
 * in. Each needs a reason and is audited; each is a new entry, never an edit.
 * A bonus and a deduction move the store's money owed to the rider (Rider
 * payable), a write-off the cash the rider owes the store.
 */
export const WALLET_ADJUSTMENT_KINDS = ["bonus", "deduction", "shortage_write_off"] as const;
export type WalletAdjustmentKind = (typeof WALLET_ADJUSTMENT_KINDS)[number];

const TYPE_OF = {
  bonus: RIDER_WALLET_ENTRY_TYPE.BONUS,
  deduction: RIDER_WALLET_ENTRY_TYPE.DEDUCTION,
  shortage_write_off: RIDER_WALLET_ENTRY_TYPE.SHORTAGE_WRITTEN_OFF,
} as const;

const WORDS = {
  bonus: "Bonus added",
  deduction: "Deduction taken",
  shortage_write_off: "Cash shortage written off",
} as const;

export async function addWalletAdjustment(params: {
  riderId: unknown;
  kind: WalletAdjustmentKind;
  amount: number;
  reason: string;
  by: unknown;
  audit: AuditContext;
  /** One request, one entry: a retry replays the first. */
  requestKey: string;
}): Promise<{ entryIds: string[] }> {
  await connectDB();
  const reason = params.reason.trim();
  if (reason.length < 5) throw new ValidationError({ reason: ["Say why, in a few words."] });

  const [wallet, settings, rider] = await Promise.all([
    RiderWallet.findOne({ riderId: params.riderId }).lean<{
      earnings: number;
      earningsByBook?: { own?: number; marketplace?: number };
      cashHeld: number;
      currency: string;
    } | null>(),
    getSettings(),
    User.findById(params.riderId).select("name").lean<{ name?: string } | null>(),
  ]);
  const currency = wallet?.currency || settings.general.defaultCurrency;
  const amount = quantizeToCurrency(Number(params.amount), currency);
  if (!Number.isFinite(amount) || amount <= 0) throw new ValidationError({ amount: ["Enter the amount."] });

  const earnings = wallet?.earnings ?? 0;
  const byBook = wallet?.earningsByBook
    ? { own: wallet.earningsByBook.own ?? 0, marketplace: wallet.earningsByBook.marketplace ?? 0 }
    : { own: earnings, marketplace: 0 };
  // The books a deduction is taken from, so neither is driven below zero.
  let deductionSplit: { own: number; marketplace: number } | null = null;
  if (params.kind === "deduction") {
    deductionSplit = allocateAcrossBooks(amount, byBook, currency);
    if (!deductionSplit) {
      throw new ValidationError({ amount: [`Cannot take more than the ${earnings} ${currency} the rider has earned.`] });
    }
  }
  if (params.kind === "shortage_write_off" && amount > (wallet?.cashHeld ?? 0) + 0.005) {
    throw new ValidationError({ amount: [`Cannot be more than the ${wallet?.cashHeld ?? 0} ${currency} the rider holds.`] });
  }

  const outcome = await runFinanceOperation({
    action: `rider_wallet:${params.kind}`,
    actorId: String(params.by),
    requestKey: params.requestKey,
    fingerprint: { riderId: String(params.riderId), kind: params.kind, amount, reason },
    riderWrite: true,
    work: async () => {
      const session = requireFinanceSession();
      const now = new Date();
      const type = TYPE_OF[params.kind];
      const parts: Array<{ book: "own" | "marketplace"; amount: number }> =
        params.kind === "deduction" && deductionSplit
          ? (["own", "marketplace"] as const).map((book) => ({ book, amount: deductionSplit![book] })).filter((part) => part.amount > 0)
          : [{ book: "own", amount }];

      const entryIds: string[] = [];
      const postings = [];
      for (const part of parts) {
        const key = `rider-wallet:adjust:${params.requestKey}:${part.book}`;
        const written = await recordWalletEntry(
          {
            riderId: params.riderId,
            type,
            amount: part.amount,
            currency,
            earningsDelta: params.kind === "bonus" ? part.amount : params.kind === "deduction" ? -part.amount : 0,
            cashHeldDelta: params.kind === "shortage_write_off" ? -part.amount : 0,
            book: part.book,
            recordedBy: params.by,
            note: reason,
            key,
          },
          session,
        );
        if (written.created && written.entryId) {
          entryIds.push(written.entryId);
          postings.push(
            ...riderWalletEntryPostings({
              key,
              id: written.entryId,
              type,
              amount: part.amount,
              currency,
              book: part.book === "own" ? LEDGER_BOOK.OWN : LEDGER_BOOK.MARKETPLACE,
              occurredAt: now,
            }),
          );
        }
      }
      return { result: { entryIds }, postings, sourceId: entryIds[0] };
    },
  });

  const { entryIds } = outcome.data as { entryIds: string[] };
  if (entryIds.length > 0) {
    await audit(params.audit, {
      action: "CREATE",
      resource: "riderWallet",
      resourceId: entryIds[0],
      resourceName: rider?.name,
      changes: {
        after: { type: TYPE_OF[params.kind], amount, currency, reason },
        summary: `${WORDS[params.kind]}: ${amount} ${currency} for ${rider?.name ?? "a rider"} - ${reason}`,
      },
      metadata: { riderId: String(params.riderId), kind: params.kind },
    });
  }
  return { entryIds };
}
