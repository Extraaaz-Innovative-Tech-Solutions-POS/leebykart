import "server-only";
import { Types } from "mongoose";
import {
  AffiliateCommission,
  AFFILIATE_COMMISSION_STATUS,
} from "@/models/affiliate-commission.model";
import { LEDGER_BOOK } from "@/lib/finance/accounts";
import { financeQuery } from "@/lib/finance/transaction";
import { roundMoney } from "@/lib/intl/money";
import { staleFinance } from "@/lib/finance/operations";

/**
 * What a vendor owes in affiliate fees — P3-2, the vendor-funded half of
 * P3-1's `Vendor.affiliate.extraRate`.
 *
 * Sums approved `AffiliateCommission` rows (`vendorAmount > 0`, `book:
 * "marketplace"` — a house row never carries a vendor rate, see
 * `createAffiliateCommissionsWork`) for one vendor, in one currency, not yet
 * claimed by EITHER collection path. `platformSettled` picks which path this
 * call is for: `true` reads the rows a payout can deduct from
 * (`vendorFeePayoutId` is the claim); `false` reads the rows the vendor
 * collected the cash for themselves, which a payout has nothing to deduct
 * from and a commission invoice bills instead (`vendorFeeInvoiceId`). The
 * two queries never overlap, by construction: a row's own `platformSettled`
 * is frozen at creation and only one of the two fields is ever set on it.
 */
export interface VendorAffiliateFeeOwedRow {
  id: string;
  vendorAmount: number;
  orderId: string;
}

export interface VendorAffiliateFeeOwed {
  currency: string;
  amount: number;
  orderCount: number;
  rows: VendorAffiliateFeeOwedRow[];
}

type OwedRow = { _id: Types.ObjectId; vendorAmount: number; orderId: Types.ObjectId };

/** The oldest rows whose running total still fits under `cap`, skipping one that would not rather than stopping at it. */
function rowsWithinCap(rows: ReadonlyArray<OwedRow>, cap: number): OwedRow[] {
  const picked: OwedRow[] = [];
  let running = 0;
  for (const row of rows) {
    const amount = Number(row.vendorAmount || 0);
    const next = roundMoney(running + amount);
    if (next <= cap) {
      picked.push(row);
      running = next;
    }
  }
  return picked;
}

export async function vendorAffiliateFeeOwed(
  vendorId: Types.ObjectId | string,
  currency: string,
  options: {
    platformSettled: boolean;
    /**
     * The most this call may come to — what a payout has room left to
     * deduct, after the regular commission already took its own share.
     * Oldest rows first; a row that would not fit is skipped rather than
     * stopping the whole scan there, so a single large row does not hold
     * back smaller ones behind it — the same reasoning
     * `commission-invoices.ts`'s own `withinCap` documents, written again
     * rather than imported from that file because it already imports this
     * one (claiming these rows from a commission invoice), and importing
     * it back would be the exact import-cycle shape a build regression
     * this build's own notes already name and warn against.
     */
    cap?: number;
  },
): Promise<VendorAffiliateFeeOwed> {
  const wanted = String(currency || "USD").trim().toUpperCase();
  const rows = await financeQuery(
    AffiliateCommission.find({
      vendorId,
      currency: wanted,
      book: LEDGER_BOOK.MARKETPLACE,
      status: { $in: [AFFILIATE_COMMISSION_STATUS.APPROVED, AFFILIATE_COMMISSION_STATUS.PAID] },
      vendorAmount: { $gt: 0 },
      platformSettled: options.platformSettled,
      vendorFeePayoutId: null,
      vendorFeeInvoiceId: null,
    }),
  )
    .select("_id vendorAmount orderId")
    .sort({ createdAt: 1, _id: 1 })
    .lean<OwedRow[]>();

  const picked = options.cap === undefined ? rows : rowsWithinCap(rows, Math.max(0, options.cap));

  return {
    currency: wanted,
    amount: roundMoney(picked.reduce((sum, row) => sum + Number(row.vendorAmount || 0), 0)),
    orderCount: new Set(picked.map((row) => String(row.orderId))).size,
    rows: picked.map((row) => ({
      id: String(row._id),
      vendorAmount: Number(row.vendorAmount || 0),
      orderId: String(row.orderId),
    })),
  };
}

/**
 * Stamp the claim field — an atomic compare-and-set per row, exactly like
 * `createPayout`'s own sub-order claim loop: the filter re-asserts "still
 * unclaimed AND still this exact amount" at write time, never a blind
 * `updateMany` that could double-claim a row under a race or silently claim
 * a different amount than the quote it came from. The amount is matched in
 * the SAME filter (not re-checked after) because a row that changed between
 * the quote and this claim — a refund's `syncAffiliateCommissions` landing
 * in between — must fail the claim exactly the way a changed sub-order
 * fails `createPayout`'s own claim.
 *
 * Throws `staleFinance()` on the first row that fails to claim, same as
 * `createPayout` does for its own order claims — the caller is expected to
 * be inside that same finance transaction, so a thrown error there rolls
 * everything in it back, including any row claimed just before it.
 */
export async function claimVendorAffiliateFeeRows(input: {
  rows: ReadonlyArray<VendorAffiliateFeeOwedRow>;
  field: "vendorFeePayoutId" | "vendorFeeInvoiceId";
  claimId: Types.ObjectId | string;
}): Promise<number> {
  let claimedTotal = 0;
  for (const row of input.rows) {
    const result = await financeQuery(
      AffiliateCommission.updateOne(
        { _id: row.id, [input.field]: null, vendorAmount: row.vendorAmount },
        { $set: { [input.field]: input.claimId } },
      ),
    );
    if (result.modifiedCount !== 1) throw staleFinance();
    claimedTotal = roundMoney(claimedTotal + row.vendorAmount);
  }
  return claimedTotal;
}

/**
 * Give an unpaid claim back — the payout (or invoice) that held it was
 * cancelled, failed, or reversed after being paid. Scoped by the exact
 * claim id, which only the one payout/invoice that made it can ever carry,
 * so this is safe as a blind `updateMany`: it can only ever release rows
 * THIS claim made, never another one's.
 */
export async function releaseVendorAffiliateFeeRows(
  claimId: Types.ObjectId | string,
  field: "vendorFeePayoutId" | "vendorFeeInvoiceId",
): Promise<number> {
  const result = await financeQuery(
    AffiliateCommission.updateMany({ [field]: claimId }, { $set: { [field]: null } }),
  );
  return result.modifiedCount;
}
