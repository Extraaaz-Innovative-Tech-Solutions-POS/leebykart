import { setRequestLocale } from "next-intl/server";
import { requireAdminPageAccess } from "@/lib/access/admin-page-guard";
import { LegalPageEditor } from "@/components/admin/online-store/legal-page-editor";

interface PageProps {
  params: Promise<{ locale: string }>;
}

export default async function AffiliateTermsEditorPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  await requireAdminPageAccess(locale);

  return <LegalPageEditor locale={locale} pageKey="affiliate-terms" />;
}
