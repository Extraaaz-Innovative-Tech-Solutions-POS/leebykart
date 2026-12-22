import "server-only";

import { ConflictError, ValidationError } from "@/lib/api/errors";
import { quantizeToCurrency } from "@/lib/intl/money";
import { Types, type ClientSession } from "mongoose";
import {
  StoreCreditAccount,
  StoreCreditTransaction,
  type IStoreCreditTransaction,
} from "@/models/store-credit.model";

/**
 * Change from a cash delivery that the rider adds to the customer's store
 * wallet instead of handing back (delivery v2 plan §6.2 M2c).
 *
 * The rules, in one place so the delivery and the tests read the same ones:
 * the store has the switch on, the order belongs to a registered customer (a
 * guest has no wallet), the customer confirmed with the delivery code (never a
 * dispatcher's override), the change is no more than what was handed over less
 * what is due, and no more than the store's maximum (0 means no cap).
 */

export const CASH_CHANGE_REASON = {
  /** The store has not switched cash change on. */
  NOT_ALLOWED: "CHANGE_NOT_ALLOWED",
  /** A guest order: no wallet to add to. */
  GUEST: "CHANGE_GUEST",
  /** No delivery code from the customer: no top-up. */
  NEEDS_CODE: "CHANGE_NEEDS_CODE",
  /** More than the store allows per delivery. */
  OVER_LIMIT: "CHANGE_OVER_LIMIT",
} as const;

/** The key a delivery's change credit is issued under: one lot per job, however often the delivery is retried. */
export const cashChangeKey = (jobId: unknown) => `cash-change:${String(jobId)}`;

export interface CashChangeSettings {
  enabled?: boolean;
  maximum?: number;
}

/**
 * Check the change a rider wants to add to a customer's wallet, and answer
 * the amount to add (rounded to the currency), or 0 when none was asked.
 * A refusal throws; nothing is written here.
 */
export function checkCashChange(params: {
  changeToWallet?: number;
  cashReceived?: number;
  amountDue: number;
  currency: string;
  settings?: CashChangeSettings | null;
  /** The order belongs to a registered customer. */
  registered: boolean;
  /** The customer's delivery code was asked for and given (no override). */
  withCode: boolean;
}): number {
  const change = quantizeToCurrency(Math.max(0, Number(params.changeToWallet) || 0), params.currency);
  if (!(change > 0)) return 0;

  if (!params.settings?.enabled) {
    throw new ConflictError("This store does not take change into the customer's wallet.", {
      reason: CASH_CHANGE_REASON.NOT_ALLOWED,
    });
  }
  if (!params.registered) {
    throw new ConflictError("A guest has no wallet to add change to.", { reason: CASH_CHANGE_REASON.GUEST });
  }
  if (!params.withCode) {
    throw new ConflictError("Change goes into the customer's wallet only with their delivery code.", {
      reason: CASH_CHANGE_REASON.NEEDS_CODE,
    });
  }
  if (!(params.amountDue > 0)) {
    throw new ValidationError({ changeToWallet: ["There is no cash to take change from on this job."] });
  }
  const spare = quantizeToCurrency(
    Math.max(0, (Number(params.cashReceived) || 0) - params.amountDue),
    params.currency,
  );
  if (change > spare) {
    throw new ValidationError({
      changeToWallet: ["The change cannot be more than what the customer handed over less what is due."],
    });
  }
  const maximum = Math.max(0, Number(params.settings.maximum) || 0);
  if (maximum > 0 && change > maximum) {
    throw new ConflictError("That is more change than the store allows in a wallet.", {
      reason: CASH_CHANGE_REASON.OVER_LIMIT,
      maximum,
    });
  }
  return change;
}

/**
 * The customer's wallet for a currency, opened before the delivery's finance
 * operation: an account made for the first time inside a transaction could
 * collide with another first credit and abort the whole delivery.
 */
export async function openCashChangeAccount(customerId: string, currency: string) {
  const find = () =>
    StoreCreditAccount.findOneAndUpdate(
      { customerId: new Types.ObjectId(customerId), currency },
      { $setOnInsert: { balance: 0 } },
      { upsert: true, returnDocument: "after" },
    ).lean<{ _id: Types.ObjectId } | null>();
  try {
    await find();
  } catch (error) {
    // Two first credits at once: the other one made the account.
    if ((error as { code?: number }).code !== 11000) throw error;
    await find();
  }
}

/**
 * The credit for the change: one lot with source `cash_change`, no expiry,
 * keyed by the job. It is written in the delivery's own finance session, so a
 * delivery that fails after it leaves no lot, and a retry finds the lot it
 * already wrote (or none, and writes it) and never a second one. The account
 * must be open (`openCashChangeAccount`).
 */
export async function issueCashChangeCredit(params: {
  customerId: string;
  jobId: unknown;
  orderId: unknown;
  orderNumber?: string | null;
  riderId: unknown;
  amount: number;
  currency: string;
  session?: ClientSession | null;
}) {
  const session = params.session ?? null;
  const idempotencyKey = cashChangeKey(params.jobId);
  const existing = await StoreCreditTransaction.findOne({ idempotencyKey })
    .session(session)
    .lean<IStoreCreditTransaction | null>();
  if (existing) return existing;

  const customerId = new Types.ObjectId(params.customerId);
  const account = await StoreCreditAccount.findOne({ customerId, currency: params.currency })
    .session(session)
    .lean<{ _id: Types.ObjectId } | null>();
  if (!account) throw new Error("Store credit account is not open for the change");

  const [lot] = await StoreCreditTransaction.create(
    [
      {
        accountId: account._id,
        customerId,
        currency: params.currency,
        type: "issue",
        amount: params.amount,
        remaining: params.amount,
        source: "cash_change",
        orderId: params.orderId ? String(params.orderId) : undefined,
        note: params.orderNumber
          ? `Change from the cash delivery of order ${params.orderNumber}`
          : "Change from a cash delivery",
        createdBy: String(params.riderId),
        idempotencyKey,
      },
    ],
    { session: session ?? undefined },
  );
  // A lot that never expires adds its whole amount to the cached balance.
  await StoreCreditAccount.updateOne({ _id: account._id }, { $inc: { balance: params.amount } }, { session: session ?? undefined });
  return lot.toObject() as IStoreCreditTransaction;
}

/** The change a rider added to the customer's wallet on this order, for the admin's order page; none when there was none. */
export async function cashChangeOfOrder(orderId: unknown): Promise<{ amount: number; currency: string } | null> {
  const lots = await StoreCreditTransaction.find({ orderId, type: "issue", source: "cash_change" })
    .select("amount currency")
    .lean<Array<{ amount: number; currency: string }>>();
  if (lots.length === 0) return null;
  const currency = lots[0].currency;
  return {
    amount: quantizeToCurrency(
      lots.filter((lot) => lot.currency === currency).reduce((sum, lot) => sum + (Number(lot.amount) || 0), 0),
      currency,
    ),
    currency,
  };
}
