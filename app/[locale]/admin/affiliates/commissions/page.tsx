import { setRequestLocale } from "next-intl/server";
import { CommissionsListView } from "@/components/admin/affiliate/commissions-list-view";

interface PageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

export default async function AdminAffiliateCommissionsPage({ params, searchParams }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const search = await searchParams;

  return <CommissionsListView locale={locale} searchParams={search} />;
}
