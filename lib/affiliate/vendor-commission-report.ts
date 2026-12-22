import "server-only";
import { Types } from "mongoose";
import { connectDB } from "@/lib/db";
import { roundMoney } from "@/lib/intl/money";

/**
 * The summary strip above `/vendor/affiliates`' own Report table (P3-2):
 * how much business affiliates have brought this vendor, and how much of
 * the vendor's own funded share has already gone out the door.
 *
 * Reads the model the soft way `affiliate-commission-admin-list.ts` already
 * does (via `@/models`, not a direct import) — until the engine exists this
 * just returns zeros rather than throwing, same reasoning that file's own
 * header comment gives.
 */
export interface VendorCommissionReportSummary {
  currency: string | null;
  /** Every non-rejected consignment an affiliate referred to this vendor. */
  salesBrought: { orderCount: number; amount: number };
  /**
   * The vendor's own funded share already paid out to the affiliate
   * (`status: "paid"` — the affiliate's own payout has gone out, which is
   * the one thing that moves a row to "paid"; see
   * `lib/affiliate/payouts.ts`). Not the same moment the VENDOR's own
   * payout/invoice claims the row — a vendor-funded share can be claimed
   * (deducted from the vendor) before, after, or around when the affiliate
   * is actually paid; this is "already settled from the affiliate's side",
   * which is what the spec names.
   */
  vendorPartPaid: number;
}

interface LooseCommissionModel {
  aggregate: (pipeline: unknown[]) => Promise<Array<Record<string, unknown>>>;
}

async function getModel(): Promise<LooseCommissionModel | undefined> {
  const models = (await import("@/models")) as Record<string, unknown>;
  return models.AffiliateCommission as LooseCommissionModel | undefined;
}

export async function fetchVendorCommissionReportSummary(
  vendorId: string,
): Promise<VendorCommissionReportSummary> {
  await connectDB();
  const model = await getModel();
  if (!model) return { currency: null, salesBrought: { orderCount: 0, amount: 0 }, vendorPartPaid: 0 };

  const vendorObjectId = new Types.ObjectId(vendorId);
  const rows = await model.aggregate([
    { $match: { vendorId: vendorObjectId, book: "marketplace", status: { $ne: "rejected" } } },
    {
      $group: {
        _id: null,
        orderCount: { $sum: 1 },
        amount: { $sum: "$baseAmount" },
        vendorPartPaid: {
          $sum: { $cond: [{ $eq: ["$status", "paid"] }, "$vendorAmount", 0] },
        },
        currency: { $first: "$currency" },
      },
    },
  ]);
  const row = rows[0];
  if (!row) return { currency: null, salesBrought: { orderCount: 0, amount: 0 }, vendorPartPaid: 0 };

  return {
    currency: row.currency ? String(row.currency) : null,
    salesBrought: {
      orderCount: Number(row.orderCount) || 0,
      amount: roundMoney(Number(row.amount) || 0),
    },
    vendorPartPaid: roundMoney(Number(row.vendorPartPaid) || 0),
  };
}
