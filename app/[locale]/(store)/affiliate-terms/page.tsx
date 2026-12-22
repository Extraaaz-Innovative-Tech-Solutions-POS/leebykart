import { setRequestLocale } from "next-intl/server";
import { LegalPageView } from "@/components/store/legal-page-view";

interface PageProps {
  params: Promise<{ locale: string }>;
}

export default async function AffiliateTermsPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  return <LegalPageView locale={locale} pageKey="affiliate-terms" />;
}
