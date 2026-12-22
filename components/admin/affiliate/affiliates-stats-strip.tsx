import { BadgeCheck, Clock3, HandCoins, Receipt, Wallet } from "lucide-react";
import { getTranslations } from "next-intl/server";
import {
  AdminStatsStrip,
  type AdminStatsStripItem,
} from "@/components/admin/admin-stats-strip";
import { fetchAdminAffiliateStats } from "@/lib/affiliate/affiliate-admin-list";
import { getStoreMoneyFormatter } from "@/lib/intl/server-currency";

/**
 * Stats strip for the Affiliates tab. Active affiliates and pending
 * applications come straight from `Affiliate`; the three money figures read
 * as zero until P1-2's commission engine integrates
 * (`lib/affiliate/commission-stats.ts`).
 */
export async function AffiliatesStatsStrip({ locale }: { locale: string }) {
  const [t, stats, money] = await Promise.all([
    getTranslations(),
    fetchAdminAffiliateStats(),
    getStoreMoneyFormatter(),
  ]);

  const count = (value: number) => new Intl.NumberFormat(locale).format(value);

  const items: AdminStatsStripItem[] = [
    {
      title: t("admin.affiliatesPage.stats.activeAffiliates.title"),
      value: count(stats.activeAffiliates),
      description: t("admin.affiliatesPage.stats.activeAffiliates.description"),
      icon: <BadgeCheck className="h-5 w-5" />,
      iconClassName: "text-green-700 bg-green-100",
    },
    {
      title: t("admin.affiliatesPage.stats.pendingApplications.title"),
      value: count(stats.pendingApplications),
      description: t("admin.affiliatesPage.stats.pendingApplications.description"),
      icon: <Clock3 className="h-5 w-5" />,
      iconClassName: "text-amber-700 bg-amber-100",
    },
    {
      title: t("admin.affiliatesPage.stats.pendingCommission.title"),
      value: money(stats.pendingCommissionAmount),
      description: t("admin.affiliatesPage.stats.pendingCommission.description"),
      icon: <Receipt className="h-5 w-5" />,
      iconClassName: "text-violet-700 bg-violet-100",
    },
    {
      title: t("admin.affiliatesPage.stats.approvedUnpaid.title"),
      value: money(stats.approvedUnpaidAmount),
      description: t("admin.affiliatesPage.stats.approvedUnpaid.description"),
      icon: <Wallet className="h-5 w-5" />,
      iconClassName: "text-cyan-700 bg-cyan-100",
    },
    {
      title: t("admin.affiliatesPage.stats.paidLast30Days.title"),
      value: money(stats.paidLast30DaysAmount),
      description: t("admin.affiliatesPage.stats.paidLast30Days.description"),
      icon: <HandCoins className="h-5 w-5" />,
      iconClassName: "text-blue-700 bg-blue-100",
    },
  ];

  return <AdminStatsStrip items={items} />;
}
