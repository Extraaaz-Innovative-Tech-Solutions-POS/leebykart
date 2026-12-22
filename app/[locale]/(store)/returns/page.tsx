import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { LegalPageView } from "@/components/store/legal-page-view";
import { getStorefrontSettings } from "@/lib/storefront/storefront-settings";

interface PageProps {
  params: Promise<{ locale: string }>;
}

// Resolved per request so the description names the store, not this app.
export async function generateMetadata(): Promise<Metadata> {
  const { storeName } = await getStorefrontSettings();

  return {
    title: "Return and Refund Policy",
    // No exchanges: the store does not offer them.
    description: `Learn how returns, refunds, eligibility, and refund timing work at ${storeName}.`,
  };
}

export default async function ReturnsPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  return <LegalPageView locale={locale} pageKey="returns" />;
}
