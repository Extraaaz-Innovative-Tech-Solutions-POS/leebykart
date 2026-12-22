import { notFound } from "next/navigation";
import { setRequestLocale } from "next-intl/server";
import { VENDOR_PERMISSIONS } from "@/config/permissions.config";
import { requireVendorAreaAccess } from "@/lib/access/vendor-area-guard";
import { getSettings } from "@/models/settings.model";
import { getAffiliateSettings } from "@/lib/affiliate/settings";
import { VendorAffiliateSettingsCard } from "@/components/vendor/affiliate/vendor-affiliate-settings-card";
import { VendorAffiliateReportSection } from "@/components/vendor/affiliate/vendor-affiliate-report-section";

interface PageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

/**
 * /vendor/affiliates — the vendor-funded extra on the platform's affiliate
 * commission (Phase 3), guarded by the same permission as Discounts. Off at
 * the admin's `vendorExtra` switch: no control, not even a locked page —
 * same `notFound()` the admin vendor detail page uses for multi-vendor mode.
 *
 * From P3-2: a Report section underneath — sales affiliates have brought
 * this vendor, the vendor's own funded share already paid out, and the
 * shared Commissions table scoped to this vendor alone.
 */
export default async function VendorAffiliatesPage({ params, searchParams }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const access = await requireVendorAreaAccess({
    locale,
    required: [VENDOR_PERMISSIONS.VIEW_DISCOUNTS],
  });

  const [settings, affiliate] = await Promise.all([getSettings(), getAffiliateSettings()]);
  if (!settings.multiVendorMode?.enabled || !affiliate.vendorExtra.enabled) {
    notFound();
  }

  const search = await searchParams;

  return (
    <div className="space-y-4">
      <VendorAffiliateSettingsCard />
      <VendorAffiliateReportSection
        locale={locale}
        vendorId={String(access.vendor._id)}
        searchParams={search}
      />
    </div>
  );
}
