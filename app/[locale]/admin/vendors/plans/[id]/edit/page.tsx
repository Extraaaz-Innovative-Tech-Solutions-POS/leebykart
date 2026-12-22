import { redirect } from "next/navigation";
import { setRequestLocale } from "next-intl/server";
import { VendorPlanForm } from "@/components/admin/vendor-plan-form";
import { getAdminTeamAccess, requireAdminPageAccess } from "@/lib/access/admin-page-guard";
import { adminVendorAccess } from "@/lib/vendors/admin-vendor-access";

interface PageProps {
  params: Promise<{ locale: string; id: string }>;
}

export default async function EditVendorPlanPage({ params }: PageProps) {
  const { locale, id } = await params;
  setRequestLocale(locale);

  const session = await requireAdminPageAccess(locale);
  if (adminVendorAccess(await getAdminTeamAccess(session.user.id)).readOnly) redirect(`/${locale}/admin/vendors`);

  return <VendorPlanForm locale={locale} planId={id} />;
}
