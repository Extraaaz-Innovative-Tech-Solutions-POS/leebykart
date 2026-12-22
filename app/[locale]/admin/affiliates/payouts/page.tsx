import { setRequestLocale } from "next-intl/server";
import { AffiliatePayoutsListView } from "@/components/admin/affiliate/affiliate-payouts-list-view";

interface PageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

export default async function AdminAffiliatePayoutsPage({ params, searchParams }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const search = await searchParams;

  return <AffiliatePayoutsListView locale={locale} searchParams={search} />;
}
