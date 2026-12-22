import { setRequestLocale } from "next-intl/server";
import { RidersListView } from "@/components/admin/delivery/riders-list-view";
import { ADMIN_AREA_PERMISSIONS as A } from "@/config/team-permissions.config";
import { getAdminTeamAccess, requireAdminPageAccess } from "@/lib/access/admin-page-guard";
import { teamHasAny } from "@/lib/access/team-permissions";

interface PageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

export default async function AdminRidersPage({ params, searchParams }: PageProps) {
  const { locale } = await params;
  const search = await searchParams;
  setRequestLocale(locale);

  const session = await requireAdminPageAccess(locale);
  const access = await getAdminTeamAccess(session.user.id);

  return (
    <RidersListView
      canAdd={teamHasAny(access, [A.ASSIGN_RIDERS])}
      mayViewPay={teamHasAny(access, [A.VIEW_RIDER_PAY, A.PAY_RIDERS])}
      searchParams={search}
    />
  );
}
