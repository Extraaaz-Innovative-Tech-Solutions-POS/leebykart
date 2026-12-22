import { ConflictError, NotFoundError, ValidationError } from "@/lib/api/errors";
import { audit, type AuditContext } from "@/lib/audit";
import { connectDB } from "@/lib/db";
import type { RiderTopUpFunds } from "@/lib/finance/postings";
import { quantizeToCurrency } from "@/lib/intl/money";
import { RIDER_WALLET_ENTRY_TYPE, RiderWalletEntry } from "@/models/rider-wallet-entry.model";
import {
  RIDER_TOP_UP_METHOD,
  RIDER_TOP_UP_STATUS,
  RiderTopUp,
  type IRiderTopUp,
  type RiderTopUpMethod,
} from "@/models/rider-top-up.model";
import type { IRiderPayFee } from "@/models/settings.model";
import { User } from "@/models/user.model";
import { getRiderWallet } from "./wallet";
import { postRiderWalletEntry } from "./wallet-ops";

/**
 * A rider's balance, the floor under it, and the top-ups that lift it (PLAN
 * §6.2 M2a). The balance is earnings less cash held: positive, the store owes
 * the rider; negative, the rider owes the store. The two underlying figures
 * stay apart in the wallet because the ledger needs them apart.
 */

/** Float noise and sub-cent dust: a balance this close under the floor is on it. */
export const BALANCE_TOLERANCE = 0.005;

/** The floor that applies to a rider: their own, else the store's; null when there is none. */
export function resolveBalanceFloor(own: number | null | undefined, store: number | null | undefined): number | null {
  const value = own ?? store;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export interface WalletStanding {
  balance: number;
  /** Absent when there is no floor. */
  minimumBalance?: number;
  jobsPaused: boolean;
  /** What a top-up must add to bring the balance back to the floor; absent when jobs are not paused. */
  topUpToResume?: number;
}

/**
 * Where a wallet stands against its floor. Below the floor the rider gets no
 * new offers (`dispatch-engine.ts` applies the same rule as a hard filter) and
 * keeps the jobs they hold.
 */
export function walletStanding(input: {
  earnings: number;
  cashHeld: number;
  currency: string;
  floor: number | null;
}): WalletStanding {
  const balance = quantizeToCurrency(input.earnings - input.cashHeld, input.currency);
  if (input.floor === null) return { balance, jobsPaused: false };
  const jobsPaused = balance < input.floor - BALANCE_TOLERANCE;
  return {
    balance,
    minimumBalance: input.floor,
    jobsPaused,
    ...(jobsPaused ? { topUpToResume: quantizeToCurrency(input.floor - balance, input.currency) } : {}),
  };
}

/** How much of a top-up pays off the cash the rider holds (all of it first); the rest becomes earnings. */
export function topUpCashPortion(amount: number, cashHeld: number, currency: string): number {
  return quantizeToCurrency(Math.min(amount, Math.max(0, cashHeld)), currency);
}

/**
 * What the pay plan's fee takes from the rider for one delivered job (D8): a
 * fixed amount, or a percent of the delivery fee the customer paid. Zero when
 * the plan has none.
 */
export function riderFeeAmount(fee: IRiderPayFee | null | undefined, deliveryCharge: number, currency: string): number {
  if (!fee || !(fee.amount > 0)) return 0;
  const raw = fee.kind === "share_of_delivery_fee" ? (Math.min(100, fee.amount) / 100) * Math.max(0, deliveryCharge) : fee.amount;
  return quantizeToCurrency(raw, currency);
}

/** A gateway the rider can top up through, as the app lists it. */
export interface TopUpGatewayOption {
  id: string;
  name: string;
  /** Paid by approving a prompt on the phone (send its number); no page opens. */
  approveOnPhone: boolean;
}

/** The offer the rider app shows: left out when the store has top-ups off or no gateway to take them. */
export function topUpOffer(
  topUps: { enabled?: boolean; presets?: number[]; minimum?: number; maximum?: number } | null | undefined,
  gateways: readonly TopUpGatewayOption[],
): { enabled: boolean; presets: number[]; minimum: number; maximum: number; gateways: TopUpGatewayOption[] } | undefined {
  if (!topUps?.enabled || gateways.length === 0) return undefined;
  return {
    enabled: true,
    presets: (topUps.presets ?? []).filter((value) => value > 0),
    minimum: topUps.minimum ?? 0,
    // 0 means no maximum, as the cash limit does.
    maximum: topUps.maximum ?? 0,
    gateways: [...gateways],
  };
}

/** Refuses an amount outside what the store allows per top-up. */
export function assertTopUpAmount(
  amount: number,
  limits: { minimum?: number; maximum?: number },
  currency: string,
): number {
  const value = quantizeToCurrency(amount, currency);
  if (!(value > 0)) throw new ValidationError({ amount: ["Enter the amount."] });
  if (limits.minimum && value < limits.minimum) {
    throw new ValidationError({ amount: [`The least one top-up can be is ${limits.minimum} ${currency}.`] });
  }
  if (limits.maximum && value > limits.maximum) {
    throw new ValidationError({ amount: [`The most one top-up can be is ${limits.maximum} ${currency}.`] });
  }
  return value;
}

const FUNDS_OF: Record<RiderTopUpMethod, RiderTopUpFunds> = {
  gateway: "gateway",
  bank_transfer: "bank",
  cash: "cash",
  other: "bank",
};

const idOf = (value: unknown) => String(value);

/**
 * Posts a top-up as wallet entry `top_up`, once. The entry pays off cash held
 * first and credits the rest as earnings, with its ledger postings, in one
 * finance operation. Safe to call as often as a verify call, a webhook and a
 * retry like: the entry has one key per top-up, and only the call that moves
 * the top-up to `paid` is the one that reports it.
 *
 * A top-up that `failed` may still be credited: money the gateway really
 * captured late is the rider's. A `paid` or `refunded` one never is.
 */
export async function creditRiderTopUp(
  topUpId: unknown,
  options: { actorId: string; audit?: AuditContext } = { actorId: "system" },
): Promise<{ topUp: IRiderTopUp; credited: boolean }> {
  await connectDB();
  let topUp = await RiderTopUp.findById(topUpId).lean<IRiderTopUp | null>();
  if (!topUp) throw new ValidationError({ topUp: ["No such top-up."] });
  if (topUp.status === RIDER_TOP_UP_STATUS.PAID || topUp.status === RIDER_TOP_UP_STATUS.REFUNDED) {
    return { topUp, credited: false };
  }

  // The split is fixed once, so every call (and every retry) posts the same entry.
  if (topUp.cashPortion === undefined) {
    const wallet = await getRiderWallet(topUp.riderId);
    const portion = topUpCashPortion(topUp.amount, wallet.cashHeld, topUp.currency);
    topUp =
      (await RiderTopUp.findOneAndUpdate(
        { _id: topUp._id, cashPortion: { $exists: false } },
        { $set: { cashPortion: portion } },
        { new: true },
      ).lean<IRiderTopUp | null>()) ?? (await RiderTopUp.findById(topUp._id).lean<IRiderTopUp>())!;
  }
  const cashPortion = topUp.cashPortion ?? 0;
  const key = `rider-topup:${idOf(topUp._id)}`;
  const posted = await postRiderWalletEntry({
    entry: {
      riderId: topUp.riderId,
      type: RIDER_WALLET_ENTRY_TYPE.TOP_UP,
      amount: topUp.amount,
      currency: topUp.currency,
      earningsDelta: quantizeToCurrency(topUp.amount - cashPortion, topUp.currency),
      cashHeldDelta: -cashPortion,
      book: topUp.book ?? "own",
      topUpId: topUp._id,
      recordedBy: topUp.recordedBy,
      note:
        topUp.method === RIDER_TOP_UP_METHOD.GATEWAY
          ? undefined
          : [topUp.method.replace("_", " "), topUp.reference, topUp.note].filter(Boolean).join(" · "),
      key,
    },
    actorId: options.actorId,
    topUpFunds: FUNDS_OF[topUp.method],
  });
  const entryId =
    posted.entryId ?? idOf((await RiderWalletEntry.findOne({ key }).select("_id").lean<{ _id: unknown } | null>())?._id);

  const paid = await RiderTopUp.findOneAndUpdate(
    { _id: topUp._id, status: { $in: [RIDER_TOP_UP_STATUS.PENDING, RIDER_TOP_UP_STATUS.FAILED] } },
    {
      $set: { status: RIDER_TOP_UP_STATUS.PAID, paidAt: new Date(), entryId },
      $unset: { failureReason: "", failedAt: "" },
    },
    { new: true },
  ).lean<IRiderTopUp | null>();
  if (!paid) return { topUp: (await RiderTopUp.findById(topUp._id).lean<IRiderTopUp>())!, credited: false };

  const rider = await User.findById(paid.riderId).select("name").lean<{ name?: string } | null>();
  await audit(options.audit ?? { userId: options.actorId === "system" ? undefined : options.actorId }, {
    action: paid.recordedBy ? "TOP_UP_RECORDED" : "TOP_UP_PAID",
    resource: "riderTopUp",
    resourceId: idOf(paid._id),
    resourceName: rider?.name,
    subjectUserId: idOf(paid.riderId),
    changes: {
      after: { amount: paid.amount, currency: paid.currency, method: paid.method, cashPortion, reference: paid.reference },
      summary: `Top-up of ${paid.amount} ${paid.currency} for ${rider?.name ?? "a rider"} (${paid.method.replace("_", " ")}): ${cashPortion} paid off cash held, ${quantizeToCurrency(paid.amount - cashPortion, paid.currency)} credited.`,
    },
    metadata: { riderId: idOf(paid.riderId), topUpId: idOf(paid._id) },
  });
  return { topUp: paid, credited: true };
}

/**
 * Gives a paid top-up back: posts `top_up_reversed`, the mirror of the entry
 * it undoes (the cash it paid off is held again, the earnings it credited are
 * taken out) with the ledger postings that reverse its own, and marks the
 * top-up `refunded`. The wallet is all this touches: sending the money back
 * to the rider is done where it was received (the gateway, the bank). Once
 * per top-up, however often it is called: the reversal has one key.
 */
export async function reverseRiderTopUp(params: {
  topUpId: string;
  by: string;
  reason?: string;
  audit: AuditContext;
}): Promise<{ topUp: IRiderTopUp; reversed: boolean }> {
  await connectDB();
  const topUp = await RiderTopUp.findById(params.topUpId).lean<IRiderTopUp | null>();
  if (!topUp) throw new NotFoundError("Top-up");
  if (topUp.status === RIDER_TOP_UP_STATUS.REFUNDED) return { topUp, reversed: false };
  if (topUp.status !== RIDER_TOP_UP_STATUS.PAID) {
    throw new ConflictError("Only a paid top-up can be refunded.", { reason: "TOP_UP_NOT_PAID" });
  }

  const cashPortion = topUp.cashPortion ?? 0;
  const creditedPortion = quantizeToCurrency(topUp.amount - cashPortion, topUp.currency);
  const key = `rider-topup:${idOf(topUp._id)}:reversed`;
  const posted = await postRiderWalletEntry({
    entry: {
      riderId: topUp.riderId,
      type: RIDER_WALLET_ENTRY_TYPE.TOP_UP_REVERSED,
      amount: topUp.amount,
      currency: topUp.currency,
      earningsDelta: -creditedPortion,
      cashHeldDelta: cashPortion,
      book: topUp.book ?? "own",
      topUpId: topUp._id,
      recordedBy: params.by,
      note: params.reason || undefined,
      key,
    },
    actorId: params.by,
    topUpFunds: FUNDS_OF[topUp.method],
  });
  const reversalEntryId =
    posted.entryId ?? idOf((await RiderWalletEntry.findOne({ key }).select("_id").lean<{ _id: unknown } | null>())?._id);

  const refunded = await RiderTopUp.findOneAndUpdate(
    { _id: topUp._id, status: RIDER_TOP_UP_STATUS.PAID },
    { $set: { status: RIDER_TOP_UP_STATUS.REFUNDED, refundedAt: new Date(), reversalEntryId } },
    { new: true },
  ).lean<IRiderTopUp | null>();
  if (!refunded) return { topUp: (await RiderTopUp.findById(topUp._id).lean<IRiderTopUp>())!, reversed: false };

  const rider = await User.findById(refunded.riderId).select("name").lean<{ name?: string } | null>();
  await audit(params.audit, {
    action: "TOP_UP_REVERSED",
    resource: "riderTopUp",
    resourceId: idOf(refunded._id),
    resourceName: rider?.name,
    subjectUserId: idOf(refunded.riderId),
    changes: {
      before: { status: RIDER_TOP_UP_STATUS.PAID },
      after: { status: RIDER_TOP_UP_STATUS.REFUNDED, amount: refunded.amount, currency: refunded.currency, cashPortion },
      summary: `Refunded the top-up of ${refunded.amount} ${refunded.currency} for ${rider?.name ?? "a rider"}: ${cashPortion} put back as cash held, ${creditedPortion} taken from earnings.${params.reason ? ` ${params.reason}` : ""}`,
    },
    metadata: { riderId: idOf(refunded.riderId), topUpId: idOf(refunded._id) },
  });
  return { topUp: refunded, reversed: true };
}

/** A top-up the gateway declined or that never settled; a late capture can still credit it. */
export async function failRiderTopUp(topUpId: unknown, reason: string): Promise<void> {
  await connectDB();
  await RiderTopUp.updateOne(
    { _id: topUpId, status: RIDER_TOP_UP_STATUS.PENDING },
    { $set: { status: RIDER_TOP_UP_STATUS.FAILED, failedAt: new Date(), failureReason: reason.slice(0, 500) } },
  );
}

/**
 * An admin records money received another way (a bank transfer, an office):
 * the same entry as an online top-up, with who recorded it. One request key,
 * one top-up: a retry returns the first.
 */
export async function recordAdminTopUp(params: {
  riderId: string;
  amount: number;
  method: Exclude<RiderTopUpMethod, "gateway">;
  reference?: string;
  note?: string;
  by: string;
  audit: AuditContext;
  requestKey: string;
  currency: string;
}): Promise<{ topUp: IRiderTopUp; credited: boolean }> {
  await connectDB();
  const amount = quantizeToCurrency(params.amount, params.currency);
  if (!(amount > 0)) throw new ValidationError({ amount: ["Enter the amount."] });
  const key = `admin-topup:${params.requestKey}`;

  let topUp = await RiderTopUp.findOne({ key }).lean<IRiderTopUp | null>();
  if (!topUp) {
    try {
      const created = await RiderTopUp.create({
        riderId: params.riderId,
        amount,
        currency: params.currency,
        status: RIDER_TOP_UP_STATUS.PENDING,
        method: params.method,
        reference: params.reference || undefined,
        key,
        recordedBy: params.by,
        note: params.note || undefined,
      });
      topUp = created.toObject() as IRiderTopUp;
    } catch (error) {
      if ((error as { code?: unknown })?.code !== 11000) throw error;
      topUp = await RiderTopUp.findOne({ key }).lean<IRiderTopUp | null>();
      if (!topUp) throw error;
    }
  }
  return creditRiderTopUp(topUp._id, { actorId: params.by, audit: params.audit });
}
