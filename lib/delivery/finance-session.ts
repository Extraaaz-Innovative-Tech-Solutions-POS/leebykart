import type { ClientSession } from "mongoose";
import { financeSession, financeWithoutTransaction } from "@/lib/finance/transaction";

/**
 * The money transaction a rider-wallet write must run inside. `runFinanceOperation`
 * opens it around the `work` it is given; calling this anywhere else is a bug
 * that would write a wallet entry outside the books, so it throws instead of
 * quietly writing one. The one answer without a session is a rider finance
 * operation running without a transaction (MONGODB_RIDER_WITHOUT_TRANSACTIONS
 * on a standalone database): the writes then go out unsessioned.
 */
export function requireFinanceSession(): ClientSession | undefined {
  const session = financeSession();
  if (session) return session;
  if (financeWithoutTransaction()) return undefined;
  throw new Error("A rider wallet write must run inside a finance operation.");
}
