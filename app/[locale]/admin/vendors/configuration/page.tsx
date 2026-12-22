import { setRequestLocale } from "next-intl/server";
import { redirect } from "next/navigation";
import { getAdminTeamAccess, requireAdminPageAccess } from "@/lib/access/admin-page-guard";
import { adminVendorAccess } from "@/lib/vendors/admin-vendor-access";
import { getSanitizedSettings } from "@/lib/settings/sanitize-settings";
import { isMultiVendorEnabled } from "@/lib/vendors/multi-vendor";
import { AdminSettingsProvider } from "@/components/admin/settings/admin-settings-context";
import { VendorConfigurationScreen } from "@/components/admin/vendor-configuration-screen";
import { localeHref } from "@/lib/i18n/locale-routing";

interface PageProps {
  params: Promise<{ locale: string }>;
}

export default async function AdminVendorConfigurationPage({
  params,
}: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await requireAdminPageAccess(locale);
  if (adminVendorAccess(await getAdminTeamAccess(session.user.id)).readOnly) redirect(`/${locale}/admin/vendors`);

  // Vendor features live entirely under multi-vendor mode; in single-vendor
  // mode this surface does not exist (the Vendors nav group is hidden too).
  if (!(await isMultiVendorEnabled())) {
    redirect(await localeHref(locale, "/admin"));
  }

  // Seed the settings client store server-side (same as the settings layout) so
  // the config renders its real values on first paint without a round-trip.
  const initialSettings = await getSanitizedSettings();

  return (
    <div className="mx-auto w-full max-w-3xl">
      <AdminSettingsProvider initialSettings={initialSettings}>
        <VendorConfigurationScreen />
      </AdminSettingsProvider>
    </div>
  );
}
