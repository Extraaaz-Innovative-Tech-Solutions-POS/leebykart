import { setRequestLocale } from "next-intl/server";
import { DispatchListView } from "@/components/admin/delivery/dispatch-list-view";
import { ADMIN_AREA_PERMISSIONS as A } from "@/config/team-permissions.config";
import { getAdminTeamAccess, requireAdminPageAccess } from "@/lib/access/admin-page-guard";
import { teamHasAny } from "@/lib/access/team-permissions";
import { connectDB } from "@/lib/db";
import { getSettings } from "@/models/settings.model";

interface PageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

export default async function AdminDispatchPage({ params, searchParams }: PageProps) {
  const { locale } = await params;
  const search = await searchParams;
  setRequestLocale(locale);

  const session = await requireAdminPageAccess(locale);
  const [access] = await Promise.all([getAdminTeamAccess(session.user.id), connectDB()]);
  const delivery = (await getSettings()).delivery;

  return (
    <DispatchListView
      settings={{
        deliveryOn: Boolean(delivery?.enabled),
        mode: delivery?.dispatch?.mode ?? "direct",
        autoAssign: Boolean(delivery?.autoAssign),
        searchRadiusKm: delivery?.dispatch?.searchRadiusKm ?? 8,
        zones: (delivery?.zones ?? []).map((zone) => ({ id: zone.id, name: zone.name })),
      }}
      canAssign={teamHasAny(access, [A.ASSIGN_RIDERS])}
      searchParams={search}
    />
  );
}
