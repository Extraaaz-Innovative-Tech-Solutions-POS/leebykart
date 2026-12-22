import { setRequestLocale } from "next-intl/server";
import { ApplicationReview } from "@/components/admin/delivery/application-review";

interface PageProps {
  params: Promise<{ locale: string; id: string }>;
}

export default async function AdminRiderApplicationPage({ params }: PageProps) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  return <ApplicationReview id={id} />;
}
