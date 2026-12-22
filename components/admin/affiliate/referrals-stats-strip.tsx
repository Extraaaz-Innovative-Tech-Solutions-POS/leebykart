import { AlertTriangle, Ban, CalendarRange, Gift } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { AdminStatsStrip, type AdminStatsStripItem } from "@/components/admin/admin-stats-strip";
import { fetchAdminReferralStats } from "@/lib/affiliate/referrals-admin-list";

/** Stats strip for the Referrals tab: this month, rewarded, in review, denied. */
export async function ReferralsStatsStrip({ locale }: { locale: string }) {
  const [t, stats] = await Promise.all([getTranslations(), fetchAdminReferralStats()]);
  const count = (value: number) => new Intl.NumberFormat(locale).format(value);

  const items: AdminStatsStripItem[] = [
    {
      title: t("admin.affiliatesPage.referrals.stats.thisMonth.title"),
      value: count(stats.thisMonth),
      description: t("admin.affiliatesPage.referrals.stats.thisMonth.description"),
      icon: <CalendarRange className="h-5 w-5" />,
      iconClassName: "text-blue-700 bg-blue-100",
    },
    {
      title: t("admin.affiliatesPage.referrals.stats.rewarded.title"),
      value: count(stats.rewarded),
      description: t("admin.affiliatesPage.referrals.stats.rewarded.description"),
      icon: <Gift className="h-5 w-5" />,
      iconClassName: "text-green-700 bg-green-100",
    },
    {
      title: t("admin.affiliatesPage.referrals.stats.inReview.title"),
      value: count(stats.inReview),
      description: t("admin.affiliatesPage.referrals.stats.inReview.description"),
      icon: <AlertTriangle className="h-5 w-5" />,
      iconClassName: "text-amber-700 bg-amber-100",
    },
    {
      title: t("admin.affiliatesPage.referrals.stats.denied.title"),
      value: count(stats.denied),
      description: t("admin.affiliatesPage.referrals.stats.denied.description"),
      icon: <Ban className="h-5 w-5" />,
      iconClassName: "text-rose-700 bg-rose-100",
    },
  ];

  return <AdminStatsStrip items={items} />;
}
