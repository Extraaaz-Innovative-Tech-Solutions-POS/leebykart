import { runFinanceOperation } from "@/lib/finance/operations";
import { riderWalletEntryPostings, type RiderPayoutMethod, type RiderTopUpFunds } from "@/lib/finance/postings";
import { financeSession, financeWithoutTransaction } from "@/lib/finance/transaction";
import { recordWalletEntry, type WalletEntryInput } from "./wallet";

/**
 * Writes one rider wallet entry and the ledger postings it causes, as one
 * finance operation (module spec §8, §18): the entry, the balances it moves
 * and the money it books succeed or fail together, once, however often the
 * same `entry.key` is sent. A key that was already used is not an error — it
 * answers with the first call's result, so a retried request or a pay run
 * that ran twice never pays or charges twice.
 *
 * Delivery pay is not written here: it shares the delivery's own transaction
 * (jobs.ts `deliverJob`), which must also close the job.
 */
export async function postRiderWalletEntry(params: {
  entry: WalletEntryInput;
  /** Who it is done as: a user id, or "system" for the pay run. */
  actorId: string;
  /** For a payout entry (or its reversal): how the money moved, which picks the cash or bank account. */
  payoutMethod?: RiderPayoutMethod;
  /** For a top-up (or its reversal): where the money landed; a gateway's account when absent. */
  topUpFunds?: RiderTopUpFunds;
  occurredAt?: Date;
}): Promise<{ created: boolean; entryId?: string; operationId: string }> {
  const { entry } = params;
  const operation = await runFinanceOperation({
    action: `rider_wallet:${entry.type}`,
    actorId: params.actorId,
    requestKey: entry.key,
    riderWrite: true,
    fingerprint: {
      riderId: String(entry.riderId),
      type: entry.type,
      amount: entry.amount,
      earningsDelta: entry.earningsDelta,
      cashHeldDelta: entry.cashHeldDelta,
    },
    work: async () => {
      const session = financeSession();
      if (!session && !financeWithoutTransaction()) throw new Error("A rider wallet entry must be written inside a finance transaction.");
      const written = await recordWalletEntry(entry, session);
      const occurredAt = params.occurredAt ?? new Date();
      return {
        result: { created: written.created, entryId: written.entryId },
        // Cash collected and handed in book nothing (cash on delivery is booked at
        // delivery), so the posting rules answer with none for them.
        postings:
          written.created && written.entryId
            ? riderWalletEntryPostings({
                key: entry.key,
                id: written.entryId,
                type: entry.type,
                amount: entry.amount,
                currency: entry.currency,
                book: entry.book ?? "own",
                occurredAt,
                payoutMethod: params.payoutMethod,
                cashHeldDelta: entry.cashHeldDelta,
                topUpFunds: params.topUpFunds,
              })
            : [],
        sourceId: written.entryId,
      };
    },
  });
  // A repeated key answers with the first call's result: nothing was created this time.
  return { ...operation.data, created: operation.data.created && !operation.replayed, operationId: operation.operationId };
}
