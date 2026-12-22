import { setRequestLocale } from "next-intl/server";
import { GuaranteesReport } from "@/components/admin/delivery/guarantees-report";

interface PageProps {
  params: Promise<{ locale: string }>;
}

export default async function AdminRiderGuaranteesPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <GuaranteesReport />;
}
