import { Clock3, RefreshCw, HandCoins, AlertTriangle } from "lucide-react";
import { getTranslations } from "next-intl/server";
import {
  AdminStatsStrip,
  type AdminStatsStripItem,
} from "@/components/admin/admin-stats-strip";
import { fetchAdminAffiliatePayoutStats } from "@/lib/affiliate/affiliate-payouts-admin-list";
import { getStoreMoneyFormatter } from "@/lib/intl/server-currency";

/** Stats strip for the Affiliates » Payouts table. */
export async function AffiliatePayoutsStatsStrip({ locale }: { locale: string }) {
  const [t, stats, money] = await Promise.all([
    getTranslations(),
    fetchAdminAffiliatePayoutStats(),
    getStoreMoneyFormatter(),
  ]);

  const count = (value: number) => new Intl.NumberFormat(locale).format(value);

  const items: AdminStatsStripItem[] = [
    {
      title: t("affiliate.payouts.admin.stats.drafts.title"),
      value: count(stats.draftCount),
      description: t("affiliate.payouts.admin.stats.drafts.description"),
      icon: <Clock3 className="h-5 w-5" />,
      iconClassName: "text-amber-700 bg-amber-100",
    },
    {
      title: t("affiliate.payouts.admin.stats.processing.title"),
      value: count(stats.processingCount),
      description: t("affiliate.payouts.admin.stats.processing.description"),
      icon: <RefreshCw className="h-5 w-5" />,
      iconClassName: "text-cyan-700 bg-cyan-100",
    },
    {
      title: t("admin.affiliatesPage.stats.paidLast30Days.title"),
      value: money(stats.paidLast30DaysAmount),
      description: t("admin.affiliatesPage.stats.paidLast30Days.description"),
      icon: <HandCoins className="h-5 w-5" />,
      iconClassName: "text-blue-700 bg-blue-100",
    },
    {
      title: t("affiliate.payouts.admin.stats.needsAttention.title"),
      value: count(stats.needsAttentionCount),
      description: t("affiliate.payouts.admin.stats.needsAttention.description"),
      icon: <AlertTriangle className="h-5 w-5" />,
      iconClassName: "text-rose-700 bg-rose-100",
    },
  ];

  return <AdminStatsStrip items={items} />;
}
