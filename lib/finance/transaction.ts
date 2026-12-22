import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import type { ClientSession } from "mongoose";
import { riderWritesMayRunWithoutTransaction, runTransaction } from "@/lib/db-transaction";
import { processSingleton } from "@/lib/process-singleton";

// Shared by every bundled copy of this module: a session one copy opens is
// the session another copy's write must join.
const context = processSingleton("finance:session", () => new AsyncLocalStorage<ClientSession>());
const effects = processSingleton("finance:after-commit", () => new AsyncLocalStorage<Array<() => Promise<void>>>());
const untransacted = processSingleton("finance:untransacted", () => new AsyncLocalStorage<true>());
export const financeSession = () => context.getStore();
/** True inside a rider finance operation running without a transaction (db-transaction.ts RIDER_WITHOUT_TRANSACTIONS_ENV). */
export const financeWithoutTransaction = () => untransacted.getStore() === true;

/** Participate in an existing stock/order transaction without nesting a session. */
export function inFinanceSession<T>(session: ClientSession, work: () => Promise<T>): Promise<T> {
  return context.run(session, work);
}

/** Attach the enclosing money transaction without changing ordinary read callers. */
export function financeQuery<T>(query: T): T {
  const session = financeSession();
  if (session) (query as { session: (s: ClientSession) => unknown }).session(session);
  return query;
}

export async function financeTransaction<T>(label: string, work: () => Promise<T>, options: { riderWrite?: boolean } = {}): Promise<T> {
  if (financeSession() || financeWithoutTransaction()) return work();
  const run = async () => ({ value: await work(), effects: effects.getStore()! });
  // Only a rider write may go on without a transaction, and only where the database allows it.
  const completed = options.riderWrite && (await riderWritesMayRunWithoutTransaction())
    ? await untransacted.run(true, () => effects.run([], run))
    : await runTransaction(label, (session) => context.run(session, () => effects.run([], run)));
  for (const effect of completed.effects) { try { await effect(); } catch (error) { console.error("Inventory post-commit effect failed:", error); } }
  return completed.value;
}

export function afterFinanceCommit(work: () => Promise<void>): boolean {
  const pending = effects.getStore();
  if (!pending) return false;
  pending.push(work);
  return true;
}

export function financeVersionFilter(version: number) {
  return version === 0
    ? { $or: [{ version: 0 }, { version: { $exists: false } }] }
    : { version };
}
