import { ConflictError, NotFoundError, ValidationError } from "@/lib/api/errors";
import { audit, type AuditContext } from "@/lib/audit";
import { connectDB } from "@/lib/db";
import { quantizeToCurrency } from "@/lib/intl/money";
import { runFinanceOperation } from "@/lib/finance/operations";
import { LEDGER_BOOK } from "@/lib/finance/accounts";
import { riderWalletEntryPostings } from "@/lib/finance/postings";
import { getNextSequence } from "@/models/counter.model";
import {
  OPEN_RIDER_PAYOUT_STATUSES,
  RIDER_PAYOUT_METHOD,
  RIDER_PAYOUT_SOURCE,
  RIDER_PAYOUT_STATUS,
  RiderPayout,
  type IRiderPayout,
  type RiderPayoutMethod,
  type RiderPayoutSource,
} from "@/models/rider-payout.model";
import { RiderWallet } from "@/models/rider-wallet.model";
import { RiderWalletEntry, RIDER_WALLET_ENTRY_TYPE } from "@/models/rider-wallet-entry.model";
import { getSettings } from "@/models/settings.model";
import { RiderProfile, type IRiderPayoutOverride } from "@/models/rider-profile.model";
import { resolvePayoutRules } from "./payout-schedule";
import { requireFinanceSession } from "./finance-session";
import { notifyPayoutRequested, notifyRiderOfPayout } from "./notify";
import { getRiderWallet, recordWalletEntry } from "./wallet";

/**
 * Rider payouts (module spec §9): a payout moves a rider's earnings to the
 * rider, paid by the store, which sends the money itself and records the
 * method and reference. Never more than earned: a payout cannot exceed the
 * earnings balance less what other open payouts already claim. Paying one
 * writes the wallet entries (one per finance book the earnings sit in) and the
 * ledger postings in a single finance operation, once, however often the
 * request is retried; a failed one puts them back.
 */

const BOOKS = ["own", "marketplace"] as const;
type Book = (typeof BOOKS)[number];

const ledgerBook = (book: Book) => (book === "own" ? LEDGER_BOOK.OWN : LEDGER_BOOK.MARKETPLACE);

export interface PayoutBalance {
  currency: string;
  /** What the store owes the rider. */
  earnings: number;
  /** Claimed by payouts that are requested or pending and not paid yet. */
  committed: number;
  /** What a new payout may be for. */
  available: number;
  byBook: { own: number; marketplace: number };
}

export async function payoutBalance(riderId: unknown): Promise<PayoutBalance> {
  await connectDB();
  const [wallet, settings, open] = await Promise.all([
    getRiderWallet(riderId),
    getSettings(),
    RiderPayout.find({ riderId, status: { $in: OPEN_RIDER_PAYOUT_STATUSES } })
      .select("amount")
      .lean<Array<{ amount: number }>>(),
  ]);
  const currency = wallet.currency || settings.general.defaultCurrency;
  const committed = quantizeToCurrency(
    open.reduce((sum, payout) => sum + payout.amount, 0),
    currency,
  );
  return {
    currency,
    earnings: wallet.earnings,
    committed,
    available: quantizeToCurrency(Math.max(0, wallet.earnings - committed), currency),
    byBook: wallet.earningsByBook,
  };
}

/**
 * How a payout is taken from the books: from the store's own book first, then
 * the marketplace's. Null when the books together hold less than the amount.
 */
export function allocateAcrossBooks(
  amount: number,
  byBook: { own: number; marketplace: number },
  currency: string,
): { own: number; marketplace: number } | null {
  const own = Math.min(amount, Math.max(0, byBook.own));
  const marketplace = quantizeToCurrency(amount - own, currency);
  if (marketplace > Math.max(0, byBook.marketplace) + 0.005) return null;
  return { own: quantizeToCurrency(own, currency), marketplace };
}

async function nextNumber(): Promise<string> {
  return `RP-${String(await getNextSequence("rider-payout")).padStart(6, "0")}`;
}

const isDuplicateKey = (error: unknown) =>
  typeof error === "object" && error !== null && (error as { code?: unknown }).code === 11000;

function event(status: IRiderPayout["status"], by?: unknown, note?: string) {
  return { at: new Date(), status, ...(by ? { by } : {}), ...(note ? { note } : {}) };
}

async function requirePayout(id: unknown): Promise<IRiderPayout> {
  await connectDB();
  const payout = await RiderPayout.findById(id).lean<IRiderPayout | null>();
  if (!payout) throw new NotFoundError("Payout");
  return payout;
}

function assertAmount(amount: number, balance: PayoutBalance, minimum = 0): number {
  const value = quantizeToCurrency(Number(amount), balance.currency);
  if (!Number.isFinite(value) || value <= 0) throw new ValidationError({ amount: ["Enter the amount."] });
  if (minimum > 0 && value < minimum) {
    throw new ValidationError({ amount: [`The least that can be paid out is ${minimum} ${balance.currency}.`] });
  }
  if (value > balance.available + 0.005) {
    throw new ValidationError({ amount: [`Cannot be more than the ${balance.available} ${balance.currency} available.`] });
  }
  return value;
}

/** How a payout was sent, checked before anything is recorded. */
function assertSentBy(method: RiderPayoutMethod, reference?: string): void {
  // "netted" is a handover's doing, never something a person records by hand.
  const chosen: string = method;
  if (!Object.values(RIDER_PAYOUT_METHOD).includes(method) || chosen === RIDER_PAYOUT_METHOD.NETTED) {
    throw new ValidationError({ method: ["Choose cash, bank transfer or mobile wallet."] });
  }
  if (method !== RIDER_PAYOUT_METHOD.CASH && !reference?.trim()) {
    throw new ValidationError({ reference: ["Enter the transaction reference."] });
  }
}

/**
 * The least a payout to this rider may be: their own minimum, else the
 * store's (Settings → Rider pay → Schedule). 0 means no minimum.
 */
export async function payoutMinimumFor(riderId: unknown): Promise<number> {
  const [settings, profile] = await Promise.all([
    getSettings(),
    RiderProfile.findOne({ userId: riderId }).select("payoutOverride").lean<{ payoutOverride?: IRiderPayoutOverride } | null>(),
  ]);
  return resolvePayoutRules(settings.riderPay?.scheduledPayouts, profile?.payoutOverride).minimum;
}

/** An admin goes below the minimum on purpose: the reason is required and goes in the audit log. */
export interface MinimumOverride {
  reason: string;
}

function checkedOverride(override?: MinimumOverride): string | undefined {
  if (!override) return undefined;
  const reason = override.reason?.trim() ?? "";
  if (reason.length < 3) throw new ValidationError({ reason: ["Say why the minimum is being overridden."] });
  return reason;
}

/** The store pays a rider: a payout made now, recorded as paid or left pending. */
export async function createPayout(params: {
  riderId: unknown;
  /** Defaults to everything available. */
  amount?: number;
  by: unknown;
  audit: AuditContext;
  markPaid?: { method: Exclude<RiderPayoutMethod, "netted">; reference?: string };
  note?: string;
  /** Pay below the rider's minimum, with a reason. */
  overrideMinimum?: MinimumOverride;
}): Promise<IRiderPayout> {
  // Refuse a payout recorded as paid without how, before one is made.
  if (params.markPaid) assertSentBy(params.markPaid.method, params.markPaid.reference);
  const overrideReason = checkedOverride(params.overrideMinimum);
  const balance = await payoutBalance(params.riderId);
  const minimum = overrideReason ? 0 : await payoutMinimumFor(params.riderId);
  const amount = assertAmount(params.amount ?? balance.available, balance, minimum);
  const created = await RiderPayout.create({
    number: await nextNumber(),
    riderId: params.riderId,
    amount,
    currency: balance.currency,
    source: RIDER_PAYOUT_SOURCE.STORE,
    status: RIDER_PAYOUT_STATUS.PENDING,
    note: params.note,
    history: [event(RIDER_PAYOUT_STATUS.PENDING, params.by, params.note)],
  });
  await audit(params.audit, {
    action: "CREATE",
    resource: "riderPayout",
    resourceId: String(created._id),
    resourceName: created.number,
    changes: { after: { amount, currency: balance.currency, status: "pending" }, summary: `Payout ${created.number} created for ${amount} ${balance.currency}` },
    metadata: { riderId: String(params.riderId), ...(overrideReason ? { minimumOverride: overrideReason } : {}) },
  });
  if (!params.markPaid) return created.toObject();
  return payPayout({ payoutId: created._id, by: params.by, audit: params.audit, ...params.markPaid });
}

/** The rider asks for a payout from the app (module spec §9): above the store's minimum, one open at a time. */
export async function requestPayout(params: {
  riderId: unknown;
  riderName?: string;
  amount?: number;
  note?: string;
}): Promise<IRiderPayout> {
  const settings = await getSettings();
  const rules = settings.riderPay?.payoutRequests;
  if (!rules?.enabled) {
    throw new ConflictError("This store does not take payout requests.", { reason: "PAYOUT_REQUESTS_OFF" });
  }
  const balance = await payoutBalance(params.riderId);
  const amount = assertAmount(params.amount ?? balance.available, balance, rules.minimum ?? 0);
  let created;
  try {
    created = await RiderPayout.create({
      number: await nextNumber(),
      riderId: params.riderId,
      amount,
      currency: balance.currency,
      source: RIDER_PAYOUT_SOURCE.RIDER_REQUEST,
      status: RIDER_PAYOUT_STATUS.REQUESTED,
      requestedAt: new Date(),
      note: params.note,
      history: [event(RIDER_PAYOUT_STATUS.REQUESTED, params.riderId, params.note)],
    });
  } catch (error) {
    if (isDuplicateKey(error)) {
      throw new ConflictError("You already have a payout request waiting.", { reason: "PAYOUT_REQUEST_OPEN" });
    }
    throw error;
  }
  await audit(
    { userId: String(params.riderId), userRole: "rider", origin: { method: "POST", path: "/payouts" } },
    {
      action: "CREATE",
      resource: "riderPayout",
      resourceId: String(created._id),
      resourceName: created.number,
      changes: { after: { amount, currency: balance.currency, status: "requested" }, summary: `Payout ${created.number} requested for ${amount} ${balance.currency}` },
      metadata: { riderId: String(params.riderId) },
    },
  );
  await notifyPayoutRequested({
    payoutId: created._id,
    number: created.number,
    riderName: params.riderName,
    amount,
    currency: balance.currency,
  });
  return created.toObject();
}

/** A scheduled draft for a pay period (module spec §9): pending, one per rider per period. */
export async function draftScheduledPayout(params: {
  riderId: unknown;
  scheduleKey: string;
  minimum: number;
  /** Created already approved (Settings → Rider pay → Schedule); off, it waits in the queue. */
  autoApprove?: boolean;
}): Promise<IRiderPayout | null> {
  const balance = await payoutBalance(params.riderId);
  if (!(balance.available > 0) || balance.available < params.minimum) return null;
  try {
    const created = await RiderPayout.create({
      number: await nextNumber(),
      riderId: params.riderId,
      amount: balance.available,
      currency: balance.currency,
      source: RIDER_PAYOUT_SOURCE.SCHEDULE,
      status: RIDER_PAYOUT_STATUS.PENDING,
      scheduleKey: params.scheduleKey,
      ...(params.autoApprove ? { approvedAt: new Date() } : {}),
      history: [
        event(RIDER_PAYOUT_STATUS.PENDING, undefined, `Drafted for ${params.scheduleKey}`),
        ...(params.autoApprove ? [event(RIDER_PAYOUT_STATUS.PENDING, undefined, "Approved automatically")] : []),
      ],
    });
    return created.toObject();
  } catch (error) {
    if (isDuplicateKey(error)) return null; // This period's draft already exists.
    throw error;
  }
}

/** A manager accepts a request: it waits to be paid. */
export async function approvePayout(params: {
  payoutId: unknown;
  by: unknown;
  audit: AuditContext;
  /** Approve an amount below the rider's minimum, with a reason. */
  overrideMinimum?: MinimumOverride;
}): Promise<IRiderPayout> {
  await connectDB();
  const overrideReason = checkedOverride(params.overrideMinimum);
  if (!overrideReason) {
    const requested = await requirePayout(params.payoutId);
    const minimum = requested.status === RIDER_PAYOUT_STATUS.REQUESTED ? await payoutMinimumFor(requested.riderId) : 0;
    if (minimum > 0 && requested.amount < minimum) {
      throw new ConflictError(`This payout is below the ${minimum} ${requested.currency} minimum.`, { reason: "PAYOUT_BELOW_MINIMUM" });
    }
  }
  const updated = await RiderPayout.findOneAndUpdate(
    { _id: params.payoutId, status: RIDER_PAYOUT_STATUS.REQUESTED },
    {
      $set: { status: RIDER_PAYOUT_STATUS.PENDING, approvedAt: new Date(), approvedBy: params.by },
      $push: { history: event(RIDER_PAYOUT_STATUS.PENDING, params.by, "Approved") },
    },
    { new: true },
  );
  if (!updated) {
    await requirePayout(params.payoutId);
    throw new ConflictError("Only a requested payout can be approved.", { reason: "PAYOUT_CHANGED" });
  }
  await audit(params.audit, {
    action: "APPROVAL",
    resource: "riderPayout",
    resourceId: String(updated._id),
    resourceName: updated.number,
    changes: {
      before: { status: "requested" },
      after: { status: "pending" },
      summary: `Payout ${updated.number} approved${overrideReason ? " below the minimum" : ""}`,
    },
    ...(overrideReason ? { metadata: { minimumOverride: overrideReason } } : {}),
  });
  return updated.toObject();
}

/**
 * The money has been sent: record how, and take it from the rider's earnings
 * and the books. All or nothing, and once: the payout is claimed by a guarded
 * status change inside the same transaction as the wallet entries.
 */
export async function payPayout(params: {
  payoutId: unknown;
  by: unknown;
  audit: AuditContext;
  method: Exclude<RiderPayoutMethod, "netted">;
  reference?: string;
}): Promise<IRiderPayout> {
  assertSentBy(params.method, params.reference);
  const payout = await requirePayout(params.payoutId);
  const reference = params.reference?.trim() || undefined;

  const outcome = await runFinanceOperation({
    action: "rider_payout:pay",
    riderWrite: true,
    actorId: String(params.by),
    requestKey: String(payout._id),
    fingerprint: { payoutId: String(payout._id), amount: payout.amount, method: params.method },
    work: async () => settlePayout(payout, { method: params.method, reference, by: params.by }),
  });
  const paid = outcome.data as IRiderPayout;

  await audit(params.audit, {
    action: "PAYMENT",
    resource: "riderPayout",
    resourceId: String(paid._id),
    resourceName: paid.number,
    changes: {
      before: { status: payout.status },
      after: { status: "paid", method: params.method, reference: reference ?? null },
      summary: `Payout ${paid.number} paid: ${paid.amount} ${paid.currency} by ${params.method}`,
    },
    metadata: { riderId: String(paid.riderId) },
  });
  await notifyRiderOfPayout({ riderId: paid.riderId, event: "paid", number: paid.number, amount: paid.amount, currency: paid.currency });
  return paid;
}

/** The wallet entries, per book, and the postings of paying a payout (inside the finance transaction). */
export async function settlePayout(
  payout: IRiderPayout,
  paying: { method: RiderPayoutMethod; reference?: string; by?: unknown; handoverId?: unknown },
) {
  const session = requireFinanceSession();
  const now = new Date();
  const wallet = await RiderWallet.findOne({ riderId: payout.riderId }).session(session ?? null).lean<{
    earnings: number;
    earningsByBook?: { own?: number; marketplace?: number };
  } | null>();
  const earnings = wallet?.earnings ?? 0;
  const byBook = wallet?.earningsByBook
    ? { own: wallet.earningsByBook.own ?? 0, marketplace: wallet.earningsByBook.marketplace ?? 0 }
    : { own: earnings, marketplace: 0 };
  const split = allocateAcrossBooks(payout.amount, byBook, payout.currency);
  if (!split) {
    throw new ConflictError("The rider's earnings no longer cover this payout.", { reason: "PAYOUT_EXCEEDS_EARNINGS" });
  }

  const updated = await RiderPayout.findOneAndUpdate(
    { _id: payout._id, status: { $in: OPEN_RIDER_PAYOUT_STATUSES } },
    {
      $set: {
        status: RIDER_PAYOUT_STATUS.PAID,
        method: paying.method,
        reference: paying.reference,
        paidAt: now,
        paidBy: paying.by,
        bookSplit: split,
        ...(paying.handoverId ? { handoverId: paying.handoverId } : {}),
      },
      $push: { history: event(RIDER_PAYOUT_STATUS.PAID, paying.by, paying.reference) },
    },
    { new: true, session },
  );
  if (!updated) throw new ConflictError("This payout has already changed.", { reason: "PAYOUT_CHANGED" });

  const netted = paying.method === RIDER_PAYOUT_METHOD.NETTED;
  const postings = [];
  for (const book of BOOKS) {
    const part = split[book];
    if (!(part > 0)) continue;
    const key = `rider-wallet:payout:${String(payout._id)}:${book}`;
    const written = await recordWalletEntry(
      {
        riderId: payout.riderId,
        type: RIDER_WALLET_ENTRY_TYPE.PAYOUT,
        amount: part,
        currency: payout.currency,
        earningsDelta: -part,
        cashHeldDelta: netted ? -part : 0,
        book,
        payoutId: payout._id,
        recordedBy: paying.by,
        note: paying.reference,
        key,
      },
      session,
    );
    if (written.created && written.entryId) {
      postings.push(
        ...riderWalletEntryPostings({
          key,
          id: written.entryId,
          type: "payout",
          amount: part,
          currency: payout.currency,
          book: ledgerBook(book),
          occurredAt: now,
          payoutMethod: paying.method,
        }),
      );
    }
  }
  return { result: updated.toObject(), postings, sourceId: payout._id };
}

/** A paid payout did not arrive (module spec §9): the amount goes back to the wallet, the entries put back. */
export async function failPayout(params: {
  payoutId: unknown;
  by: unknown;
  audit: AuditContext;
  reason: string;
}): Promise<IRiderPayout> {
  const reason = params.reason.trim();
  if (reason.length < 3) throw new ValidationError({ reason: ["Say what went wrong."] });
  const payout = await requirePayout(params.payoutId);
  if (payout.status !== RIDER_PAYOUT_STATUS.PAID) {
    throw new ConflictError("Only a paid payout can be marked as not arrived.", { reason: "PAYOUT_CHANGED" });
  }

  const outcome = await runFinanceOperation({
    action: "rider_payout:fail",
    riderWrite: true,
    actorId: String(params.by),
    requestKey: String(payout._id),
    fingerprint: { payoutId: String(payout._id), reason },
    work: async () => {
      const session = requireFinanceSession();
      const now = new Date();
      const updated = await RiderPayout.findOneAndUpdate(
        { _id: payout._id, status: RIDER_PAYOUT_STATUS.PAID },
        {
          $set: { status: RIDER_PAYOUT_STATUS.FAILED, failedAt: now, failureReason: reason },
          $push: { history: event(RIDER_PAYOUT_STATUS.FAILED, params.by, reason) },
        },
        { new: true, session },
      );
      if (!updated) throw new ConflictError("This payout has already changed.", { reason: "PAYOUT_CHANGED" });

      const originals = await RiderWalletEntry.find({ payoutId: payout._id, type: RIDER_WALLET_ENTRY_TYPE.PAYOUT })
        .session(session ?? null)
        .lean<Array<{ amount: number; book?: Book; cashHeldDelta: number }>>();
      const postings = [];
      for (const original of originals) {
        const book: Book = original.book === "marketplace" ? "marketplace" : "own";
        const key = `rider-wallet:payout:${String(payout._id)}:${book}:reversed`;
        const written = await recordWalletEntry(
          {
            riderId: payout.riderId,
            type: RIDER_WALLET_ENTRY_TYPE.PAYOUT_REVERSED,
            amount: original.amount,
            currency: payout.currency,
            earningsDelta: original.amount,
            cashHeldDelta: -original.cashHeldDelta,
            book,
            payoutId: payout._id,
            recordedBy: params.by,
            note: reason,
            key,
          },
          session,
        );
        if (written.created && written.entryId) {
          postings.push(
            ...riderWalletEntryPostings({
              key,
              id: written.entryId,
              type: "payout_reversed",
              amount: original.amount,
              currency: payout.currency,
              book: ledgerBook(book),
              occurredAt: now,
              payoutMethod: payout.method,
            }),
          );
        }
      }
      return { result: updated.toObject(), postings, sourceId: payout._id };
    },
  });
  const failed = outcome.data as IRiderPayout;
  await audit(params.audit, {
    action: "STATUS_CHANGE",
    resource: "riderPayout",
    resourceId: String(failed._id),
    resourceName: failed.number,
    changes: { before: { status: "paid" }, after: { status: "failed" }, summary: `Payout ${failed.number} did not arrive - ${reason}` },
    metadata: { riderId: String(failed.riderId), reason },
  });
  await notifyRiderOfPayout({ riderId: failed.riderId, event: "failed", number: failed.number, amount: failed.amount, currency: failed.currency });
  return failed;
}

/** A request or a pending payout is called off, by the rider (their own request) or a manager. */
export async function cancelPayout(params: {
  payoutId: unknown;
  by: unknown;
  audit: AuditContext;
  /** Set when the rider is the one cancelling: only their own, only a request. */
  asRider?: unknown;
}): Promise<IRiderPayout> {
  await connectDB();
  const filter: Record<string, unknown> = params.asRider
    ? { _id: params.payoutId, riderId: params.asRider, status: RIDER_PAYOUT_STATUS.REQUESTED }
    : { _id: params.payoutId, status: { $in: OPEN_RIDER_PAYOUT_STATUSES } };
  const updated = await RiderPayout.findOneAndUpdate(
    filter,
    {
      $set: { status: RIDER_PAYOUT_STATUS.CANCELLED, cancelledAt: new Date(), cancelledBy: params.by },
      $push: { history: event(RIDER_PAYOUT_STATUS.CANCELLED, params.by) },
    },
    { new: true },
  );
  if (!updated) {
    const existing = await RiderPayout.findOne(
      params.asRider ? { _id: params.payoutId, riderId: params.asRider } : { _id: params.payoutId },
    )
      .select("_id")
      .lean();
    if (!existing) throw new NotFoundError("Payout");
    throw new ConflictError("This payout can no longer be cancelled.", { reason: "PAYOUT_CHANGED" });
  }
  await audit(params.audit, {
    action: "STATUS_CHANGE",
    resource: "riderPayout",
    resourceId: String(updated._id),
    resourceName: updated.number,
    changes: { after: { status: "cancelled" }, summary: `Payout ${updated.number} cancelled` },
  });
  return updated.toObject();
}

export type { RiderPayoutSource };
