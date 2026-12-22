import { Types } from "mongoose";
import { ValidationError } from "@/lib/api/errors";
import { audit, type AuditContext } from "@/lib/audit";
import { connectDB } from "@/lib/db";
import { quantizeToCurrency } from "@/lib/intl/money";
import { runFinanceOperation } from "@/lib/finance/operations";
import { getNextSequence } from "@/models/counter.model";
import { DeliveryJob, DELIVERY_JOB_STATUS } from "@/models/delivery-job.model";
import { RiderCashHandover, type IRiderCashHandover } from "@/models/rider-cash-handover.model";
import { RIDER_PAYOUT_METHOD, RIDER_PAYOUT_SOURCE, RIDER_PAYOUT_STATUS, RiderPayout } from "@/models/rider-payout.model";
import { RIDER_WALLET_ENTRY_TYPE } from "@/models/rider-wallet-entry.model";
import { getSettings } from "@/models/settings.model";
import { User } from "@/models/user.model";
import { requireFinanceSession } from "./finance-session";
import { historyEvent } from "./history";
import { notifyRiderOfCashReceived } from "./notify";
import { payoutBalance, settlePayout } from "./payouts";
import { getRiderWallet, recordWalletEntry } from "./wallet";

/**
 * A cashier receiving cash from a rider (module spec §6).
 *
 * Collecting and handing in cash creates no ledger entries on its own (cash on
 * delivery is booked when the order is delivered, module spec §18); it moves
 * the rider's `cashHeld`, and the cash each delivered job still owes. With the
 * netting switch on, the rider's pay is taken out of the same handover: the
 * system works out how much (never typed), records it as a `netted` payout and
 * lowers both balances together. That is the one part that touches the books
 * (Rider payable down, cash up), so the whole handover runs as one finance
 * operation: the receipt, the balances, the jobs it covers and the netted
 * payout succeed or fail together, once, however often the request is retried.
 */
export interface HandoverQuote {
  currency: string;
  cashHeld: number;
  /** What the rider has earned and not claimed by another payout. */
  payAvailable: number;
  net: boolean;
  /** The cash the cashier should count: everything held, less the netted pay. */
  expectedCash: number;
  /** The cash this handover takes (counted). */
  amount: number;
  /** The pay taken out of what is still owed. */
  netted: number;
  /** What the rider still holds afterwards. */
  shortage: number;
}

/**
 * What a handover would do, from the balances now. `amount` defaults to the
 * cash expected; the netted pay is worked out from it, never typed.
 */
export async function quoteCashHandover(params: {
  riderId: unknown;
  amount?: number;
  net?: boolean;
}): Promise<HandoverQuote> {
  const [balance, settings] = await Promise.all([payoutBalance(params.riderId), getSettings()]);
  const wallet = await getRiderWallet(params.riderId);
  const currency = balance.currency;
  const q = (value: number) => quantizeToCurrency(Math.max(0, value), currency);
  const net = params.net ?? settings.riderPay?.nettingDefault ?? false;
  const cashHeld = q(wallet.cashHeld);
  const payAvailable = net ? balance.available : 0;
  const expectedCash = q(cashHeld - Math.min(payAvailable, cashHeld));
  const amount = q(params.amount ?? expectedCash);
  if (amount > cashHeld + 0.005) {
    throw new ValidationError({ amount: [`Cannot be more than the ${cashHeld} ${currency} this rider holds.`] });
  }
  const netted = q(Math.min(payAvailable, cashHeld - amount));
  return {
    currency,
    cashHeld,
    payAvailable: balance.available,
    net,
    expectedCash,
    amount,
    netted,
    shortage: q(cashHeld - amount - netted),
  };
}

/**
 * Which delivered jobs' cash a handover covers (module spec §6, "oldest first
 * by default"): the cashier's choice first, in the order given, then the
 * oldest still owing. Returns each job's share; what is left over after every
 * job is covered is not attributed to one.
 */
export function allocateToJobs(
  total: number,
  jobs: ReadonlyArray<{ id: string; owed: number }>,
  chosen: readonly string[] = [],
): Array<{ id: string; covered: number }> {
  const order = [
    ...chosen.flatMap((id) => jobs.filter((job) => job.id === id)),
    ...jobs.filter((job) => !chosen.includes(job.id)),
  ];
  const out: Array<{ id: string; covered: number }> = [];
  let left = total;
  for (const job of order) {
    if (left <= 0.0049) break;
    const covered = Math.min(left, job.owed);
    if (covered > 0) {
      out.push({ id: job.id, covered });
      left -= covered;
    }
  }
  return out;
}

export async function createCashHandover(params: {
  riderId: unknown;
  /** The cash counted; defaults to the cash expected. */
  amount?: number;
  /** Take the rider's pay out of the cash. Defaults to the store's setting. */
  net?: boolean;
  /** The jobs the cashier chose to cover, oldest first among the rest. */
  jobIds?: unknown[];
  receivedBy: unknown;
  audit: AuditContext;
  note?: string;
  branchId?: unknown;
  /** The open POS register session whose drawer the cash goes into. */
  tillSessionId?: string;
  /** The merchant scope of that session (lib/pos/register-session.ts `registerVendorScope`). */
  tillVendorId?: string;
  /** One request, one handover: a retry with the same key replays the first. */
  requestKey: string;
}): Promise<{ handover: IRiderCashHandover; quote: HandoverQuote; tillRecorded: boolean | null }> {
  await connectDB();
  const quote = await quoteCashHandover({ riderId: params.riderId, amount: params.amount, net: params.net });
  if (!(quote.amount > 0) && !(quote.netted > 0)) {
    throw new ValidationError({ amount: ["Enter the amount received."] });
  }
  const riderId = new Types.ObjectId(String(params.riderId));
  const payoutNumber = quote.netted > 0 ? `RP-${String(await getNextSequence("rider-payout")).padStart(6, "0")}` : null;

  // Refuse before any money moves if the till cannot take the cash.
  let tillSession: { vendorId: string; sessionId: string } | null = null;
  if (params.tillSessionId && params.tillVendorId && quote.amount > 0) {
    const { loadSession } = await import("@/lib/pos/register-session");
    const till = await loadSession(params.tillVendorId, params.tillSessionId);
    if (till.status !== "open") throw new ValidationError({ tillSessionId: ["That register is closed."] });
    tillSession = { vendorId: params.tillVendorId, sessionId: params.tillSessionId };
  }

  const outcome = await runFinanceOperation({
    action: "rider_cash:handover",
    riderWrite: true,
    actorId: String(params.receivedBy),
    requestKey: params.requestKey,
    fingerprint: {
      riderId: String(riderId),
      amount: quote.amount,
      net: quote.net,
      jobIds: (params.jobIds ?? []).map(String),
    },
    work: async () => {
      const session = requireFinanceSession();
      const total = quantizeToCurrency(quote.amount + quote.netted, quote.currency);

      // The jobs whose cash this covers.
      const outstanding = await DeliveryJob.find({
        riderId,
        status: DELIVERY_JOB_STATUS.DELIVERED,
        cashCollected: { $gt: 0 },
      })
        .sort({ deliveredAt: 1, _id: 1 })
        .select("cashCollected cashSettled")
        .session(session ?? null)
        .lean<Array<{ _id: unknown; cashCollected: number; cashSettled?: number }>>();
      const owing = outstanding
        .map((job) => ({ id: String(job._id), owed: quantizeToCurrency(job.cashCollected - (job.cashSettled ?? 0), quote.currency) }))
        .filter((job) => job.owed > 0);
      const covers = allocateToJobs(total, owing, (params.jobIds ?? []).map(String));

      const [handover] = await RiderCashHandover.create(
        [
          {
            riderId,
            amount: quote.amount,
            currency: quote.currency,
            jobIds: covers.map((cover) => new Types.ObjectId(cover.id)),
            receivedBy: params.receivedBy,
            ...(quote.netted > 0 ? { nettedPayout: quote.netted } : {}),
            heldBefore: quote.cashHeld,
            shortage: quote.shortage,
            ...(params.branchId ? { branchId: params.branchId } : {}),
            ...(tillSession ? { tillSessionId: new Types.ObjectId(tillSession.sessionId) } : {}),
            note: params.note,
          },
        ],
        { session },
      );
      for (const cover of covers) {
        await DeliveryJob.updateOne(
          { _id: cover.id },
          {
            $inc: { cashSettled: cover.covered },
            $push: { history: historyEvent("cash_settled", params.receivedBy, String(cover.covered)) },
          },
          { session },
        );
      }

      if (quote.amount > 0) {
        await recordWalletEntry(
          {
            riderId,
            type: RIDER_WALLET_ENTRY_TYPE.CASH_HANDED_IN,
            amount: quote.amount,
            currency: quote.currency,
            earningsDelta: 0,
            cashHeldDelta: -quote.amount,
            handoverId: handover._id,
            recordedBy: params.receivedBy,
            note: params.note,
            key: `rider-wallet:${String(handover._id)}:handed-in`,
          },
          session,
        );
      }

      // The rider's pay, taken out of what they still owe.
      let postings: Awaited<ReturnType<typeof settlePayout>>["postings"] = [];
      let payoutId: unknown;
      if (quote.netted > 0 && payoutNumber) {
        const [payout] = await RiderPayout.create(
          [
            {
              number: payoutNumber,
              riderId,
              amount: quote.netted,
              currency: quote.currency,
              source: RIDER_PAYOUT_SOURCE.HANDOVER,
              status: RIDER_PAYOUT_STATUS.PENDING,
              handoverId: handover._id,
              history: [{ at: new Date(), status: RIDER_PAYOUT_STATUS.PENDING, by: params.receivedBy, note: "Netted at a cash handover" }],
            },
          ],
          { session },
        );
        const settled = await settlePayout(payout.toObject(), {
          method: RIDER_PAYOUT_METHOD.NETTED,
          by: params.receivedBy,
          handoverId: handover._id,
        });
        postings = settled.postings;
        payoutId = payout._id;
        await RiderCashHandover.updateOne({ _id: handover._id }, { $set: { payoutId } }, { session });
      }

      return {
        result: { handoverId: String(handover._id), payoutId: payoutId ? String(payoutId) : undefined },
        postings,
        sourceId: handover._id,
      };
    },
  });

  const { handoverId } = outcome.data as { handoverId: string };
  const handover = (await RiderCashHandover.findById(handoverId).lean<IRiderCashHandover | null>())!;

  // The cash goes into the till's drawer so the end-of-day count matches. Done
  // after the money is safely recorded and idempotent on the handover, so a
  // retry of this request puts it there if it did not get there the first time.
  let tillRecorded: boolean | null = null;
  if (tillSession) {
    try {
      const { addCashEvent } = await import("@/lib/pos/register-session");
      const rider = await User.findById(riderId).select("name").lean<{ name?: string } | null>();
      await addCashEvent({
        vendorId: tillSession.vendorId,
        sessionId: tillSession.sessionId,
        kind: "in",
        amount: quote.amount,
        reason: `Rider cash: ${rider?.name ?? "rider"}`,
        by: String(params.receivedBy),
        requestId: `rider-${handoverId}`,
      });
      tillRecorded = true;
    } catch (error) {
      console.error("The rider's cash could not be put in the till's drawer", handoverId, error);
      tillRecorded = false;
    }
  }

  await audit(params.audit, {
    action: "CREATE",
    resource: "riderWallet",
    resourceId: handoverId,
    changes: {
      after: { amount: quote.amount, netted: quote.netted, shortage: quote.shortage, currency: quote.currency },
      summary: `Cash received from a rider: ${quote.amount} ${quote.currency}${quote.netted > 0 ? `, ${quote.netted} of their pay netted` : ""}${quote.shortage > 0 ? `, ${quote.shortage} still held` : ""}`,
    },
    metadata: { riderId: String(riderId), handoverId },
  });
  await notifyRiderOfCashReceived({
    riderId,
    handoverId,
    amount: quote.amount,
    netted: quote.netted,
    shortage: quote.shortage,
    currency: quote.currency,
  });
  return { handover, quote, tillRecorded };
}
