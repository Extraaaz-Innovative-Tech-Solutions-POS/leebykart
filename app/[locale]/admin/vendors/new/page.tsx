import { setRequestLocale } from "next-intl/server";
import { notFound, redirect } from "next/navigation";
import { getAdminTeamAccess, requireAdminPageAccess } from "@/lib/access/admin-page-guard";
import { adminVendorAccess } from "@/lib/vendors/admin-vendor-access";
import { isMultiVendorEnabled } from "@/lib/vendors/multi-vendor";
import { VendorForm } from "@/components/admin/vendor-form";

interface PageProps {
  params: Promise<{ locale: string }>;
}

export default async function NewVendorPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await requireAdminPageAccess(locale);
  if (adminVendorAccess(await getAdminTeamAccess(session.user.id)).readOnly) redirect(`/${locale}/admin/vendors`);
  if (!(await isMultiVendorEnabled())) notFound();

  return <VendorForm />;
}
