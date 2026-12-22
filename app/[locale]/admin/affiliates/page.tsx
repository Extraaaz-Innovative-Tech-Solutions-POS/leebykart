import { setRequestLocale } from "next-intl/server";
import { resolveAffiliatesCanManage } from "@/lib/affiliate/affiliate-admin-access";
import { AffiliatesListView } from "@/components/admin/affiliate/affiliates-list-view";

interface PageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

export default async function AdminAffiliatesPage({ params, searchParams }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const search = await searchParams;

  // The layout already enforced the view permission; this only separates
  // view from manage for the row menu (suspend/reinstate/ban/custom rate).
  const canManage = await resolveAffiliatesCanManage();

  return <AffiliatesListView locale={locale} canManage={canManage} searchParams={search} />;
}
