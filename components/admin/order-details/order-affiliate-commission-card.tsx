import { getTranslations } from "next-intl/server";
import { Handshake } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getAffiliateCommissionRowsForOrder } from "@/lib/affiliate/commission-stats";
import { formatCurrency } from "@/lib/intl/money";

const STATUS_STYLES: Record<string, string> = {
  pending: "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300",
  approved: "bg-green-100 text-green-800 dark:bg-green-500/20 dark:text-green-300",
  paid: "bg-blue-100 text-blue-800 dark:bg-blue-500/20 dark:text-blue-300",
  reversed: "bg-slate-100 text-slate-700 dark:bg-slate-500/20 dark:text-slate-300",
  rejected: "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300",
};

/**
 * The order's affiliate commission rows (one per consignment, P1-2). Renders
 * nothing when the order has no commission rows at all — an un-attributed
 * order, or one created before P1-2 integrated — so this card never shows an
 * empty shell on most orders.
 */
export async function OrderAffiliateCommissionCard({ orderId }: { orderId: string }) {
  const [t, rows] = await Promise.all([
    getTranslations("admin.orderDetails.affiliateCommission"),
    getAffiliateCommissionRowsForOrder(orderId),
  ]);

  if (rows.length === 0) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Handshake className="h-4 w-4 text-muted-foreground" />
          {t("title")}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {rows.map((row) => (
          <div
            key={row._id}
            className="flex items-center justify-between gap-3 border-b py-2 text-sm last:border-0"
          >
            <div>
              <p className="font-medium">{formatCurrency(row.amount, row.currency)}</p>
              <p className="text-xs text-muted-foreground">
                {t("rate", { rate: row.rate })} · {formatCurrency(row.baseAmount, row.currency)} {t("base")}
              </p>
            </div>
            <span
              className={`inline-flex items-center rounded-sm px-2 py-1 text-[12px] font-medium ${STATUS_STYLES[row.status] ?? STATUS_STYLES.pending}`}
            >
              {t(`status.${row.status}`)}
            </span>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
