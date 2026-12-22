import "server-only";
import { Types } from "mongoose";
import { Affiliate, CustomerProfile, User } from "@/models";
import {
  AffiliatePayout,
  AFFILIATE_PAYOUT_PAID_FROM,
  type AffiliatePayoutPaidFrom,
  type AffiliatePayoutStatus,
} from "@/models/affiliate-payout.model";
import { AffiliateCommissionRows } from "@/lib/affiliate/commission-rows";
import { getAffiliateSettings } from "@/lib/affiliate/settings";
import { ValidationError } from "@/lib/api/errors";
import { quantizeToCurrency } from "@/lib/intl/money";
import { LEDGER_BOOK, type LedgerBook } from "@/lib/finance/accounts";
import { issueStoreCredit, revokeAffiliatePayoutCredit } from "@/lib/store-credit/store-credit";
import {
  financeQuery,
  financeSession,
  financeVersionFilter,
} from "@/lib/finance/transaction";
import { runFinanceOperation, staleFinance, touchVendorFinance } from "@/lib/finance/operations";
import {
  affiliatePayoutPaidPostings,
  affiliatePayoutReversalPostings,
  affiliatePayoutStoreCreditPostings,
} from "@/lib/finance/postings";
import type { LedgerPosting } from "@/lib/finance/ledger";
import type { AuditContext } from "@/lib/audit";
import { afterResponse } from "@/lib/after-response";
import { refundedMerchandise } from "@/lib/rewards/refunded-merchandise";

/**
 * Affiliate payouts (P1-4 — D3). Copies the vendor payout rules
 * (lib/finance/payout-service.ts) wherever they apply: `runFinanceOperation`
 * for idempotent, optimistic-concurrency writes; `settlementPostings` frozen
 * on the payout so a later reversal replays exactly what was posted, never a
 * recomputation that could drift from history.
 */

const BOOKS = Object.values(LEDGER_BOOK) as LedgerBook[];

/** Canonical IDs keep differently-cased API inputs on the same money lock. */
const touchAffiliateFinance = (id: unknown, currency: string) =>
  touchVendorFinance(new Types.ObjectId(String(id)), currency);

const AFFILIATE_PAYOUT_TRANSITIONS: Record<string, readonly AffiliatePayoutStatus[]> = {
  draft: ["draft", "processing", "paid", "cancelled"],
  processing: ["processing", "paid", "failed", "cancelled"],
  paid: ["paid", "returned"],
  failed: ["failed"],
  cancelled: ["cancelled"],
  returned: ["returned"],
};

function sumByBook(rows: Array<{ book?: string; amount?: number | null }>): Record<LedgerBook, number> {
  const totals: Record<string, number> = { [LEDGER_BOOK.OWN]: 0, [LEDGER_BOOK.MARKETPLACE]: 0 };
  for (const row of rows) {
    const book = row.book === LEDGER_BOOK.MARKETPLACE ? LEDGER_BOOK.MARKETPLACE : LEDGER_BOOK.OWN;
    totals[book] += Number(row.amount || 0);
  }
  return totals as Record<LedgerBook, number>;
}

/**
 * Per book: Σ postedAmount over commission rows that are approved or paid,
 * minus Σ paid payouts. A refund after a payout lowers the commission row's
 * postedAmount (P1-2's job — syncAffiliateCommissions), so a negative balance
 * here needs nothing special done to it: it is already the right number, and
 * the next draft's `amount = max(0, balance)` absorbs it on its own.
 */
export async function affiliateBalance(
  affiliateId: string,
  currency: string,
): Promise<Record<LedgerBook, number> & { total: number }> {
  const affiliateObjectId = new Types.ObjectId(affiliateId);
  const cur = currency.toUpperCase();
  const earnedRows = await financeQuery(
    AffiliateCommissionRows.find({
      affiliateId: affiliateObjectId,
      currency: cur,
      status: { $in: ["approved", "paid"] },
    }),
  )
    .select("book postedAmount")
    .lean<Array<{ book?: string; postedAmount?: number }>>();
  const paidRows = await financeQuery(
    AffiliatePayout.find({ affiliateId: affiliateObjectId, currency: cur, status: "paid" }),
  )
    .select("byBook")
    .lean<Array<{ byBook?: Array<{ book: string; amount: number }> }>>();
  const earned = sumByBook(earnedRows.map((row) => ({ book: row.book, amount: row.postedAmount })));
  const paid = sumByBook(paidRows.flatMap((row) => row.byBook || []));
  const result = {} as Record<LedgerBook, number> & { total: number };
  let total = 0;
  for (const book of BOOKS) {
    const value = quantizeToCurrency((earned[book] || 0) - (paid[book] || 0), cur);
    result[book] = value;
    total += value;
  }
  result.total = quantizeToCurrency(total, cur);
  return result;
}

export type AffiliatePayoutDraftInput = {
  affiliateId: string;
  currency: string;
  actorId: string;
  requestKey: string;
  now?: Date;
};

/** Base cycle key. Cancelled/failed/returned payouts can have a replacement. */
function affiliatePayoutKey(affiliateId: string, currency: string, when: Date): string {
  return `${affiliateId}:${when.toISOString().slice(0, 7)}:${currency.toUpperCase()}`;
}

function payoutMonth(when: Date) {
  return { $gte: new Date(Date.UTC(when.getUTCFullYear(), when.getUTCMonth(), 1)), $lt: new Date(Date.UTC(when.getUTCFullYear(), when.getUTCMonth() + 1, 1)) };
}

const REQUOTE_MESSAGE = "Commissions or balance changed after this payout was drafted. Cancel it and create a new payout.";

/** Re-check both ownership and money, including refunds on older paid rows.
 * New earnings may accrue beside a draft; they cannot replace a changed source. */
async function validatePayoutSources(payout: InstanceType<typeof AffiliatePayout>) {
  const rows = await financeQuery(AffiliateCommissionRows.find({
    $or: [{ _id: { $in: payout.commissionIds } }, { payoutId: payout._id }],
  })).select("_id affiliateId currency book postedAmount status payoutId orderId vendorId baseAmount refundedBase originalPlatformAmount originalVendorAmount").lean();
  const expected = new Set(payout.commissionIds.map(String));
  if (rows.length !== expected.size || rows.some(row =>
    !expected.has(String(row._id)) || String(row.payoutId) !== String(payout._id) ||
    String(row.affiliateId) !== String(payout.affiliateId) || row.currency !== payout.currency || row.status !== "approved"
  )) throw new ValidationError(REQUOTE_MESSAGE);
  if (quantizeToCurrency(rows.reduce((sum, row) => sum + row.postedAmount, 0), payout.currency) !== payout.gross) {
    throw new ValidationError(REQUOTE_MESSAGE);
  }
  if (payout.commissionSnapshot) {
    const snapshots = new Map(payout.commissionSnapshot.map(row => [String(row.commissionId), row]));
    if (snapshots.size !== expected.size || rows.some(row => {
      const snapshot = snapshots.get(String(row._id));
      return !snapshot || snapshot.book !== row.book || snapshot.amount !== row.postedAmount;
    })) throw new ValidationError(REQUOTE_MESSAGE);
  }
  for (const row of rows) {
    const refunded = quantizeToCurrency(Math.min(row.baseAmount, Math.max(0,
      await refundedMerchandise(String(row.orderId), { vendorId: row.vendorId }))), payout.currency);
    if (refunded !== (row.refundedBase || 0) || (row.refundedBase > 0 &&
      (row.originalPlatformAmount == null || row.originalVendorAmount == null))) throw new ValidationError(REQUOTE_MESSAGE);
  }
  const balance = await affiliateBalance(String(payout.affiliateId), payout.currency);
  const booked = sumByBook(payout.byBook);
  if (!(payout.amount > 0) || quantizeToCurrency(BOOKS.reduce((sum, book) => sum + booked[book], 0), payout.currency) !== payout.amount ||
    BOOKS.some(book => balance[book] < booked[book])) throw new ValidationError(REQUOTE_MESSAGE);
}

export async function createAffiliatePayoutDraft(input: AffiliatePayoutDraftInput) {
  const now = input.now ?? new Date();
  const currency = input.currency.toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new ValidationError({ currency: ["Choose a valid currency"] });

  const key = affiliatePayoutKey(input.affiliateId, currency, now);
  let created: Record<string, unknown> | undefined;
  const outcome = await runFinanceOperation({
    action: "affiliate-payout:create",
    actorId: input.actorId,
    requestKey: input.requestKey,
    fingerprint: { affiliateId: input.affiliateId, currency, key },
    work: async () => {
      await touchAffiliateFinance(input.affiliateId, currency);
      const open = await financeQuery(AffiliatePayout.exists({ affiliateId: input.affiliateId, currency, status: { $in: ["draft", "processing"] } }));
      if (open) throw new ValidationError("An unpaid payout already reserves this affiliate's balance. Pay or cancel it before drafting another.");
      const cycle = await financeQuery(AffiliatePayout.find({ affiliateId: input.affiliateId, currency, periodEnd: payoutMonth(now) }))
        .select("_id status").sort({ createdAt: -1, _id: -1 }).lean();
      if (cycle.some(row => row.status === "paid")) throw new ValidationError("A payout for this affiliate, month and currency is already paid");
      const draftKey = cycle.length ? `${key}:retry:${cycle[0]._id}` : key;

      const affiliate = await financeQuery(Affiliate.findById(input.affiliateId))
        .select("payout status tax")
        .lean<{
          payout?: { method?: string; details?: unknown; currency?: string };
          status?: string;
          tax?: { status?: string };
        } | null>();
      if (!affiliate) throw new ValidationError("Affiliate not found");
      if (affiliate.status !== "approved") throw new ValidationError("Only an approved affiliate can be paid");
      if (!affiliate.payout?.method) {
        throw new ValidationError("Confirm the affiliate's payout details before drafting a payout");
      }

      const settings = await getAffiliateSettings();
      if (settings.requireTaxInfo && affiliate.tax?.status !== "verified") {
        throw new ValidationError(
          "This store requires verified tax information before paying an affiliate — verify it on the affiliate's detail page first",
        );
      }
      const minimum = settings.minPayoutByCurrency[currency] ?? 0;

      const unpaidRows = await financeQuery(
        AffiliateCommissionRows.find({
          affiliateId: new Types.ObjectId(input.affiliateId),
          currency,
          status: "approved",
          // Matches both "the field is missing" and "the field is null" —
          // the real `AffiliateCommission` schema defaults it to null, so an
          // `$exists: false` filter here would never match a real row.
          payoutId: null,
        }),
      )
        .select("_id book postedAmount")
        .lean<Array<{ _id: Types.ObjectId; book?: string; postedAmount?: number }>>();
      const grossByBook = sumByBook(unpaidRows.map((row) => ({ book: row.book, amount: row.postedAmount })));
      const gross = quantizeToCurrency(grossByBook[LEDGER_BOOK.OWN] + grossByBook[LEDGER_BOOK.MARKETPLACE], currency);

      const balance = await affiliateBalance(input.affiliateId, currency);
      const amount = Math.max(0, balance.total);
      const negativeRecovered = quantizeToCurrency(Math.max(0, gross - amount), currency);

      // A reversed refund can restore earnings on already-paid commissions.
      // That balance is payable too, even with no newly approved row to claim.
      if (amount <= 0) throw new ValidationError("No payable amount");
      if (amount < minimum) throw new ValidationError("Below the minimum payout for this currency");

      const byBook = BOOKS.map((book) => ({ book, amount: balance[book] }));
      // D3: the extra store credit, only on that route. Computed at draft
      // time (not at pay time) so the draft itself shows what the affiliate
      // will actually receive.
      const bonusAmount =
        affiliate.payout.method === "store_credit"
          ? quantizeToCurrency((amount * settings.creditBonusPercent) / 100, currency)
          : 0;

      const payout = new AffiliatePayout({
        affiliateId: input.affiliateId,
        currency,
        periodEnd: now,
        commissionIds: unpaidRows.map((row) => row._id),
        commissionSnapshot: unpaidRows.map(row => ({ commissionId: row._id, book: row.book || LEDGER_BOOK.OWN, amount: row.postedAmount || 0 })),
        gross,
        negativeRecovered,
        amount,
        byBook,
        bonusAmount,
        method: affiliate.payout.method,
        payeeSnapshot: { method: affiliate.payout.method, details: affiliate.payout.details },
        status: "draft",
        key: draftKey,
        createdBy: input.actorId,
        statusHistory: [{ status: "draft", at: now, by: input.actorId }],
      });
      await payout.save({ session: financeSession() });

      if (unpaidRows.length) {
        const claim = await financeQuery(
          AffiliateCommissionRows.updateMany(
            { _id: { $in: unpaidRows.map((row) => row._id) }, payoutId: null },
            { $set: { payoutId: payout._id } },
          ),
        );
        if (claim.modifiedCount !== unpaidRows.length) throw staleFinance();
      }

      created = payout.toObject() as unknown as Record<string, unknown>;
      return { result: created, sourceId: payout._id, vendorId: input.affiliateId, postings: [] };
    },
  });
  if (created) notifyAffiliatePayoutAfterCommit(created, "created");
  return outcome;
}

function notifyAffiliatePayoutAfterCommit(
  payout: Record<string, unknown>,
  event: "created" | "paid" | "returned" | "failed" | "cancelled",
) {
  afterResponse(async () => {
    const { notifyAffiliatePayout } = await import("@/lib/notifications/notifications");
    await notifyAffiliatePayout({ payout: payout as Parameters<typeof notifyAffiliatePayout>[0]["payout"], event });
  });
}

export type AffiliatePayoutUpdateInput = {
  id: string;
  actorId: string;
  requestKey: string;
  expectedVersion: number;
  status?: AffiliatePayoutStatus;
  note?: string;
  paidFrom?: AffiliatePayoutPaidFrom | "";
  reference?: string;
  reversedAt?: string;
  auditContext?: AuditContext;
};

export const affiliatePayoutUpdateAction = (id: string) => `affiliate-payout:update:${id}`;

export async function updateAffiliatePayout(input: AffiliatePayoutUpdateInput) {
  let settled: { event: "paid" | "returned" | "failed" | "cancelled"; payout: Record<string, unknown> } | undefined;
  const outcome = await runFinanceOperation({
    action: affiliatePayoutUpdateAction(input.id),
    actorId: input.actorId,
    requestKey: input.requestKey,
    fingerprint: {
      status: input.status,
      note: input.note,
      paidFrom: input.paidFrom,
      reference: input.reference,
      reversedAt: input.reversedAt,
      version: input.expectedVersion,
    },
    work: async () => {
      const payout = await financeQuery(
        AffiliatePayout.findOne({ _id: input.id, ...financeVersionFilter(input.expectedVersion) }),
      );
      if (!payout) throw staleFinance();
      await touchAffiliateFinance(payout.affiliateId, payout.currency);

      const previous = payout.toObject();
      const status = input.status || payout.status;
      const moved = status !== payout.status;
      if (!AFFILIATE_PAYOUT_TRANSITIONS[payout.status]?.includes(status)) {
        throw new ValidationError("Invalid payout transition");
      }
      if (
        input.paidFrom !== undefined &&
        input.paidFrom !== "" &&
        !AFFILIATE_PAYOUT_PAID_FROM.includes(input.paidFrom as AffiliatePayoutPaidFrom)
      ) {
        throw new ValidationError({ paidFrom: ["Choose bank, cash or gateway"] });
      }
      if (input.note !== undefined) payout.note = input.note.trim();
      if (input.reference !== undefined) payout.reference = input.reference.trim();
      if (input.paidFrom !== undefined && !payout.paidAt) payout.paidFrom = input.paidFrom || undefined;

      let postings: LedgerPosting[] = [];
      const now = new Date();

      if (moved && (status === "processing" || status === "paid")) {
        // A write holds eligibility stable until commit: a simultaneous ban or
        // tax edit must serialize with the payment rather than follow a stale read.
        const affiliate = await financeQuery(Affiliate.findOneAndUpdate(
          { _id: payout.affiliateId, status: "approved" }, { $inc: { __v: 1 } }, { returnDocument: "after" },
        )).select("status tax.status").lean();
        if (affiliate?.status !== "approved") throw new ValidationError("Only an approved affiliate can be paid");
        const settings = await getAffiliateSettings();
        if (settings.requireTaxInfo && affiliate.tax?.status !== "verified") throw new ValidationError("Verify the affiliate's tax information before paying this payout");
        if (await financeQuery(AffiliatePayout.exists({
          _id: { $ne: payout._id }, affiliateId: payout.affiliateId, currency: payout.currency, status: { $in: ["draft", "processing"] },
        }))) throw new ValidationError("Another unpaid payout reserves this balance. Cancel the duplicate payout first.");
        await validatePayoutSources(payout);
      }

      if (moved && status === "paid") {
        const sendsMoney = payout.method !== "store_credit";
        if (sendsMoney && !AFFILIATE_PAYOUT_PAID_FROM.includes(payout.paidFrom as AffiliatePayoutPaidFrom)) {
          throw new ValidationError({ paidFrom: ["Choose the account the payment left"] });
        }
        payout.paidAt = now;
        payout.paidBy = input.actorId;

        if (payout.method === "store_credit") {
          const affiliate = await financeQuery(Affiliate.findById(payout.affiliateId))
            .select("userId")
            .lean<{ userId?: Types.ObjectId } | null>();
          if (!affiliate?.userId) throw new ValidationError("Affiliate not found");
          const customer = await financeQuery(CustomerProfile.findOne({ userId: affiliate.userId }))
            .select("_id")
            .lean<{ _id: Types.ObjectId } | null>();
          if (!customer) throw new ValidationError("The affiliate has no customer account to credit yet");
          postings = affiliatePayoutStoreCreditPostings(payout.toObject());
          const creditAmount = quantizeToCurrency(Number(payout.amount) + Number(payout.bonusAmount || 0), payout.currency);
          if (creditAmount > 0) {
            const lot = await issueStoreCredit({
              customerId: affiliate.userId,
              currency: payout.currency,
              amount: creditAmount,
              source: "affiliate_payout",
              idempotencyKey: `affpayout:${payout._id}`,
              createdBy: input.actorId,
            });
            payout.storeCreditTransactionId = lot._id;
          }
        } else {
          postings = affiliatePayoutPaidPostings(payout.toObject());
        }
        payout.settlementPostings = postings;

        const stamped = await financeQuery(
          AffiliateCommissionRows.updateMany({ payoutId: payout._id }, { $set: { status: "paid" } }),
        );
        if (payout.commissionIds.length > 0 && stamped.matchedCount !== payout.commissionIds.length) {
          throw staleFinance();
        }
      } else if (moved && status === "returned") {
        if (!input.note?.trim()) throw new ValidationError("Explain why the payment returned");
        const at = input.reversedAt ? new Date(input.reversedAt) : now;
        if (!Number.isFinite(at.getTime()) || (previous.paidAt && at < previous.paidAt) || at > now) {
          throw new ValidationError("Invalid return date");
        }
        payout.reversedAt = at;
        payout.reversedBy = input.actorId;
        const original = (previous.settlementPostings as LedgerPosting[] | undefined) ?? [];
        if (!original.length) throw new ValidationError("Historical settlement evidence is missing; review the payout before reversing it");
        postings = affiliatePayoutReversalPostings({ settlementPostings: original, reversedAt: at });
        if (payout.method === "store_credit") {
          if (!payout.storeCreditTransactionId) throw new ValidationError("Historical store-credit evidence is missing; review this payout before returning it");
          await revokeAffiliatePayoutCredit({ lotId: payout.storeCreditTransactionId, payoutId: payout._id, currency: payout.currency,
            amount: quantizeToCurrency(payout.amount + payout.bonusAmount, payout.currency), at, actorId: input.actorId });
        }
        await financeQuery(
          AffiliateCommissionRows.updateMany(
            { payoutId: payout._id },
            { $set: { status: "approved" }, $unset: { payoutId: "" } },
          ),
        );
      } else if (moved && ["failed", "cancelled"].includes(status)) {
        await financeQuery(
          AffiliateCommissionRows.updateMany({ payoutId: payout._id }, { $unset: { payoutId: "" } }),
        );
      }

      payout.status = status;
      payout.version = input.expectedVersion + 1;
      if (moved) {
        payout.statusHistory.push({ status, at: now, by: input.actorId, note: input.note?.trim() });
      }
      await payout.save({ session: financeSession() });
      if (moved && ["paid", "returned", "failed", "cancelled"].includes(status)) {
        settled = {
          event: status as "paid" | "returned" | "failed" | "cancelled",
          payout: payout.toObject() as unknown as Record<string, unknown>,
        };
      }
      return {
        result: payout.toObject() as unknown as Record<string, unknown>,
        sourceId: payout._id,
        vendorId: payout.affiliateId,
        postings,
      };
    },
  });
  if (settled) notifyAffiliatePayoutAfterCommit(settled.payout, settled.event);
  return outcome;
}

export type ScheduledAffiliatePayoutOutcome = {
  created: Array<{ affiliateId: string; currency: string; payoutId: string }>;
  skipped: Array<{ affiliateId: string; currency: string; reason: string }>;
  stoppedEarly: boolean;
  /** The due day this run drafted against (`YYYY-MM-DD`, UTC), or null when today was not due. */
  dueDay: string | null;
};

/** Catch-up window, same idea as the vendor schedule's (lib/finance/scheduled-payouts.ts). */
const PAYOUT_DAY_CATCH_UP_DAYS = 3;

/** The payout day (`YYYY-MM-DD`, UTC) still due within the catch-up window, or null. */
function latestAffiliatePayoutDay(dayOfMonth: number, now: Date): string | null {
  for (let back = 0; back < PAYOUT_DAY_CATCH_UP_DAYS; back++) {
    const day = new Date(now.getTime() - back * 86_400_000);
    if (new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate())).getUTCDate() === dayOfMonth) {
      return day.toISOString().slice(0, 10);
    }
  }
  return null;
}

/**
 * Drafts every eligible affiliate's payout on `payoutDayOfMonth` (P1-4's
 * spec): approved, with confirmed payout details, one draft per currency
 * they have approved or paid commission in. Idempotent per affiliate,
 * currency and month through `createAffiliatePayoutDraft`'s own `key` and
 * `requestKey` — a second run the same day, or a retry after a timeout,
 * creates nothing twice.
 */
export async function runScheduledAffiliatePayouts(
  params: { now?: Date; budgetMs?: number } = {},
): Promise<ScheduledAffiliatePayoutOutcome> {
  const now = params.now ?? new Date();
  const budgetMs = params.budgetMs ?? 45_000;
  const started = Date.now();
  const outcome: ScheduledAffiliatePayoutOutcome = { created: [], skipped: [], stoppedEarly: false, dueDay: null };

  const settings = await getAffiliateSettings();
  if (!settings.enabled) return outcome;
  const dueDay = latestAffiliatePayoutDay(settings.payoutDayOfMonth, now);
  if (!dueDay) return outcome;
  outcome.dueDay = dueDay;
  const dueAt = new Date(`${dueDay}T00:00:00.000Z`);

  let lastId: Types.ObjectId | null = null;
  for (;;) {
    if (Date.now() - started > budgetMs) { outcome.stoppedEarly = true; return outcome; }
    const affiliates: Array<{ _id: Types.ObjectId }> = await Affiliate.find({
      status: "approved",
      "payout.method": { $exists: true },
      ...(lastId ? { _id: { $gt: lastId } } : {}),
    })
      .select("_id")
      .sort({ _id: 1 })
      .limit(200)
      .lean();
    if (!affiliates.length) break;
    lastId = affiliates[affiliates.length - 1]._id;

    for (const affiliate of affiliates) {
      if (Date.now() - started > budgetMs) { outcome.stoppedEarly = true; return outcome; }
      const affiliateId = String(affiliate._id);
      const currencies = await AffiliateCommissionRows.distinct("currency", {
        affiliateId: affiliate._id,
        status: { $in: ["approved", "paid"] },
      }) as string[];

      for (const currency of currencies) {
        const existing = await AffiliatePayout.findOne({ affiliateId: affiliate._id, currency,
          $or: [{ status: { $in: ["draft", "processing"] } }, { status: "paid", periodEnd: payoutMonth(dueAt) }],
        }).select("_id").lean();
        if (existing) continue;
        const previous = await AffiliatePayout.findOne({ affiliateId: affiliate._id, currency, periodEnd: payoutMonth(dueAt) })
          .sort({ createdAt: -1, _id: -1 }).select("_id").lean();
        try {
          const draft = await createAffiliatePayoutDraft({
            affiliateId,
            currency,
            actorId: "system",
            requestKey: `schedule:${affiliateId}:${currency}:${dueDay}${previous ? `:retry:${previous._id}` : ""}`,
            now: dueAt,
          });
          const data = draft.data as { _id?: unknown };
          outcome.created.push({ affiliateId, currency, payoutId: String(data._id ?? "") });
        } catch (error) {
          outcome.skipped.push({ affiliateId, currency, reason: error instanceof Error ? error.message : "create failed" });
        }
      }
    }
  }
  return outcome;
}

export type YearlyAffiliatePayoutTotal = {
  affiliateId: string;
  name: string;
  email: string;
  currency: string;
  total: number;
};

/**
 * Per affiliate and currency, the total actually paid in a calendar year
 * (gross + any store-credit bonus) — for the affiliate's own tax filing
 * (P4-2 spec, the admin Payouts tab's yearly export). Sums only
 * `status: "paid"` rows, keyed by `paidAt`: a draft, a failed send or a
 * returned payment was never actually paid, whatever its `createdAt` says.
 */
export async function summarizeYearlyAffiliatePayouts(
  year: number,
): Promise<YearlyAffiliatePayoutTotal[]> {
  const start = new Date(`${year}-01-01T00:00:00.000Z`);
  const end = new Date(`${year + 1}-01-01T00:00:00.000Z`);

  const rows = await AffiliatePayout.find({ status: "paid", paidAt: { $gte: start, $lt: end } })
    .select("affiliateId currency amount bonusAmount")
    .lean<Array<{ affiliateId: Types.ObjectId; currency: string; amount: number; bonusAmount?: number }>>();
  if (rows.length === 0) return [];

  const affiliateIds = [...new Set(rows.map((row) => String(row.affiliateId)))];
  const affiliates = await Affiliate.find({ _id: { $in: affiliateIds } })
    .select("userId")
    .lean<Array<{ _id: Types.ObjectId; userId: Types.ObjectId }>>();
  const userIdByAffiliate = new Map(affiliates.map((a) => [String(a._id), String(a.userId)]));
  const userIds = [...new Set(affiliates.map((a) => String(a.userId)))];
  const users = await User.find({ _id: { $in: userIds } })
    .select("name email")
    .lean<Array<{ _id: Types.ObjectId; name?: string; email?: string }>>();
  const userById = new Map(users.map((user) => [String(user._id), user]));

  const totals = new Map<string, YearlyAffiliatePayoutTotal>();
  for (const row of rows) {
    const affiliateId = String(row.affiliateId);
    const key = `${affiliateId}:${row.currency}`;
    const userId = userIdByAffiliate.get(affiliateId);
    const user = userId ? userById.get(userId) : undefined;
    const entry = totals.get(key) ?? {
      affiliateId,
      name: user?.name || "",
      email: user?.email || "",
      currency: row.currency,
      total: 0,
    };
    entry.total = quantizeToCurrency(
      entry.total + Number(row.amount || 0) + Number(row.bonusAmount || 0),
      row.currency,
    );
    totals.set(key, entry);
  }

  return Array.from(totals.values()).sort(
    (a, b) => a.name.localeCompare(b.name) || a.currency.localeCompare(b.currency),
  );
}
