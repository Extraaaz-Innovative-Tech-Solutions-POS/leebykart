import { setRequestLocale } from "next-intl/server";
import { RiderDetail } from "@/components/admin/delivery/rider-detail";
import { ADMIN_AREA_PERMISSIONS as A } from "@/config/team-permissions.config";
import { getAdminTeamAccess, requireAdminPageAccess } from "@/lib/access/admin-page-guard";
import { teamHasAny } from "@/lib/access/team-permissions";
import { connectDB } from "@/lib/db";
import { getSettings } from "@/models/settings.model";

interface PageProps {
  params: Promise<{ locale: string; id: string }>;
}

export default async function AdminRiderPage({ params }: PageProps) {
  const { locale, id } = await params;
  setRequestLocale(locale);

  const session = await requireAdminPageAccess(locale);
  const [access] = await Promise.all([getAdminTeamAccess(session.user.id), connectDB()]);
  const settings = await getSettings();
  const plans = (settings.riderPay?.plans ?? []).map((plan) => ({
    id: plan.id,
    name: plan.name,
    isDefault: Boolean(plan.isDefault),
  }));

  return (
    <RiderDetail
      riderId={id}
      payPlans={plans}
      storeDefaults={{
        maxActiveJobs: settings.delivery?.maxActiveJobsDefault ?? 5,
        cashLimit: settings.delivery?.cashLimit ?? 0,
        minimumBalance: settings.riderPay?.wallet?.minimumBalance ?? null,
      }}
      currency={settings.general?.defaultCurrency || "USD"}
      canPay={teamHasAny(access, [A.PAY_RIDERS])}
      canViewPay={teamHasAny(access, [A.VIEW_RIDER_PAY, A.PAY_RIDERS])}
      canViewDocuments={teamHasAny(access, [A.VIEW_RIDER_APPLICATIONS, A.REVIEW_RIDER_APPLICATIONS])}
      canReviewDocuments={teamHasAny(access, [A.REVIEW_RIDER_APPLICATIONS])}
    />
  );
}
