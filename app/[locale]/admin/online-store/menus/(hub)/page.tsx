import { getTranslations, setRequestLocale } from "next-intl/server";
import { AppNavigationEditor } from "@/components/admin/online-store/app-navigation-editor";
import { NavigationHub } from "@/components/admin/menus/navigation-hub";
import { requireAdminPageAccess } from "@/lib/access/admin-page-guard";
import { getAppStorefrontForAdmin } from "@/lib/app-storefront/get-app-storefront";
import {
  isDemoModeEnabled,
  STORE_BUILDER_DEMO_MODE_MESSAGE,
} from "@/lib/demo-mode";
import { getAdminStoreChannel } from "@/lib/storefront/store-channel-server";

interface PageProps {
  params: Promise<{ locale: string }>;
}

export default async function AdminMenusPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  await requireAdminPageAccess(locale);

  // Online Store → Mobile App: the app's navigation is its tab bar; the
  // menus below are the website's.
  if ((await getAdminStoreChannel()) === "app") {
    const [{ navigation }, t] = await Promise.all([
      getAppStorefrontForAdmin(),
      getTranslations({ locale }),
    ]);
    const words = (key: string, fallback: string) =>
      t.has(key as never) ? t(key as never) : fallback;
    return (
      <div className="mx-auto w-full max-w-6xl space-y-6">
        <div className="space-y-2">
          <h1 className="text-3xl font-semibold tracking-tight">
            {words("admin.appNavigation.title", "Navigation")}
          </h1>
          <p className="max-w-3xl text-sm text-muted-foreground md:text-base">
            {words(
              "admin.appNavigation.description",
              "Choose the tabs along the bottom of the app and their order, and see the bar on the phone before you save.",
            )}
          </p>
        </div>
        <AppNavigationEditor
          locale={locale}
          initial={navigation}
          demoMode={{
            enabled: isDemoModeEnabled(),
            message: STORE_BUILDER_DEMO_MODE_MESSAGE,
          }}
        />
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4">
      <NavigationHub />
    </div>
  );
}
