import { Suspense } from "react";
import { AppSideNotice } from "@/components/admin/online-store/app-side-notice";
import { StoreChannelSwitch } from "@/components/admin/online-store/store-channel-switch";
import { requireAdminArea } from "@/lib/access/admin-page-guard";
import { getAdminStoreChannel } from "@/lib/storefront/store-channel-server";

/**
 * Opens /admin/online-store to the administrators whose team role reaches it
 * (lib/access/team-route-permissions.ts); anyone else lands on the first area
 * they do reach.
 *
 * Every screen under it sits beneath the Web | Mobile App switch: the same
 * menus edit the website or the shopper app. On a wide screen the switch sits
 * in the admin header beside Browse Website instead (admin-header.tsx).
 */
export default async function AdminOnlineStoreAreaLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  await requireAdminArea(locale, "/admin/online-store");
  const channel = await getAdminStoreChannel();
  return (
    <>
      <div className="mb-4 flex lg:hidden">
        {/* The switch reads the page being edited from the URL. */}
        <Suspense fallback={null}>
          <StoreChannelSwitch initial={channel} />
        </Suspense>
      </div>
      {channel === "app" ? <AppSideNotice /> : null}
      {children}
    </>
  );
}
