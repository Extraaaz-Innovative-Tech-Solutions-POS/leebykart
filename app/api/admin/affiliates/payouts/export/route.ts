import { withApi } from "@/lib/api/handler";
import { connectDB } from "@/lib/db";
import { AffiliatePayout } from "@/models/affiliate-payout.model";
import { buildCsv, csvResponse } from "@/lib/finance/csv";
import { isWalletPayoutMethod } from "@/lib/affiliate/payout-methods";

/**
 * A batch file for every open draft, by method: bank, wallet (bKash, MTN MoMo)
 * or an account on another gateway. Carries the affiliate's real payout
 * details — gated by the payouts-manage area, same as recording a payout
 * (lib/access/team-route-permissions.ts).
 */
export const GET = withApi(
  { auth: "admin", rateLimit: { action: "admin:affiliate-payouts:export", preset: "lenient" } },
  async ({ request }) => {
    const method = (new URL(request.url).searchParams.get("method") || "").trim();
    await connectDB();
    const filter: Record<string, unknown> = { status: "draft" };
    if (method) filter.method = method;
    const rows = await AffiliatePayout.find(filter)
      .populate("affiliateId", "userId")
      .sort({ createdAt: 1 })
      .lean();

    const headers = ["Affiliate", "Method", "Currency", "Amount", "Bonus", "Account name", "Account number", "Bank", "Branch", "Routing/SWIFT", "Wallet number", "Account", "PayPal email", "Payout ID"];
    const csvRows = rows.map((row) => {
      const details = (row.payeeSnapshot?.details || {}) as Record<string, unknown>;
      return [
        String(row.affiliateId?._id ?? row.affiliateId ?? ""),
        row.method,
        row.currency,
        row.amount,
        row.bonusAmount || 0,
        details.accountName ?? "",
        details.accountNumber ?? "",
        details.bank ?? "",
        details.branch ?? "",
        details.routingOrSwift ?? "",
        isWalletPayoutMethod(row.method) ? details.number ?? "" : "",
        details.account ?? "",
        row.method === "paypal" ? details.email ?? "" : "",
        String(row._id),
      ];
    });

    return csvResponse(`affiliate-payouts-${new Date().toISOString().slice(0, 10)}.csv`, buildCsv(headers, csvRows));
  },
);
