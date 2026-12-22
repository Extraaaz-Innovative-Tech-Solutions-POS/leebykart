import { setRequestLocale } from "next-intl/server";
import { resolveAffiliatesCanManage } from "@/lib/affiliate/affiliate-admin-access";
import { ReferralsListView } from "@/components/admin/affiliate/referrals-list-view";

interface PageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

export default async function AdminAffiliateReferralsPage({ params, searchParams }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const search = await searchParams;

  // The layout already enforced the view permission; this only separates
  // view from approve/deny for the row menu.
  const canManage = await resolveAffiliatesCanManage();

  return <ReferralsListView locale={locale} canManage={canManage} searchParams={search} />;
}
