import { setRequestLocale } from "next-intl/server";
import { RiderPayoutsListView } from "@/components/admin/delivery/rider-payouts-list-view";
import { ADMIN_AREA_PERMISSIONS as A } from "@/config/team-permissions.config";
import { getAdminTeamAccess, requireAdminPageAccess } from "@/lib/access/admin-page-guard";
import { teamHasAny } from "@/lib/access/team-permissions";

interface PageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

export default async function AdminRiderPayoutsPage({ params, searchParams }: PageProps) {
  const { locale } = await params;
  const search = await searchParams;
  setRequestLocale(locale);

  const session = await requireAdminPageAccess(locale);
  const access = await getAdminTeamAccess(session.user.id);

  return <RiderPayoutsListView canPay={teamHasAny(access, [A.PAY_RIDERS])} searchParams={search} />;
}
