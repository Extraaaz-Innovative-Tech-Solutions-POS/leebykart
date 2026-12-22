import { setRequestLocale } from "next-intl/server";
import { resolveAffiliatesCanManage } from "@/lib/affiliate/affiliate-admin-access";
import { ApplicationsListView } from "@/components/admin/affiliate/applications-list-view";

interface PageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

export default async function AdminAffiliateApplicationsPage({ params, searchParams }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const search = await searchParams;

  const canManage = await resolveAffiliatesCanManage();

  return <ApplicationsListView locale={locale} canManage={canManage} searchParams={search} />;
}
