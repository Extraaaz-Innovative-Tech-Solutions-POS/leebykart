import { getTranslations, setRequestLocale } from "next-intl/server";
import { requireAdminPageAccess } from "@/lib/access/admin-page-guard";
import { buildPageSwitcher } from "@/lib/storefront/pages/page-switcher";
import {
  AppCheckoutEditor,
  type WebCheckoutSummary,
} from "@/components/admin/online-store/app-checkout-editor";
import { CheckoutBuilder } from "@/components/admin/online-store/checkout-builder";
import { getAppStorefrontForAdmin } from "@/lib/app-storefront/get-app-storefront";
import {
  CONFIGURABLE_ADDRESS_FIELDS,
  normalizeCheckoutSettings,
} from "@/lib/checkout/checkout-config";
import {
  isDemoModeEnabled,
  STORE_BUILDER_DEMO_MODE_MESSAGE,
} from "@/lib/demo-mode";
import { getAdminStoreChannel } from "@/lib/storefront/store-channel-server";
import { getSettings } from "@/models/settings.model";
import { paymentProtectionFactsFor } from "@/lib/checkout/payment-protection-server";

interface PageProps {
  params: Promise<{ locale: string }>;
}

export default async function OnlineStoreCheckoutPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  await requireAdminPageAccess(locale);

  const settings = await getSettings();

  // Online Store → Mobile App: the app's checkout is the website's with the
  // few things the store changed for the app (lib/app-storefront/checkout.ts).
  if ((await getAdminStoreChannel()) === "app") {
    const [{ checkout }, t] = await Promise.all([
      getAppStorefrontForAdmin(),
      getTranslations({ locale }),
    ]);
    const words = (key: string, fallback: string) =>
      t.has(key as never) ? t(key as never) : fallback;
    const web = normalizeCheckoutSettings(settings.checkout);
    const webFields = {} as WebCheckoutSummary["fields"];
    for (const field of CONFIGURABLE_ADDRESS_FIELDS) {
      webFields[field] = web.fields[field].visibility;
    }
    return (
      <div className="mx-auto w-full max-w-3xl space-y-6">
        <div className="space-y-2">
          <h1 className="text-3xl font-semibold tracking-tight">
            {words("admin.appCheckout.title", "Checkout")}
          </h1>
          <p className="text-sm text-muted-foreground md:text-base">
            {words(
              "admin.appCheckout.description",
              "The app's checkout follows the website's. Change here only what should be different in the app.",
            )}
          </p>
        </div>
        <AppCheckoutEditor
          initial={checkout}
          web={{
            guestCheckout: web.accounts.guestCheckout,
            contactMode: web.contact.mode,
            orderNote: web.orderNote.visibility,
            marketingOptIn: web.contact.marketingOptIn.enabled,
            smsOptIn: web.contact.smsOptIn.enabled,
            fields: webFields,
          }}
          demoMode={{
            enabled: isDemoModeEnabled(),
            message: STORE_BUILDER_DEMO_MODE_MESSAGE,
          }}
        />
      </div>
    );
  }

  // The same switcher the section builder shows — see `buildPageSwitcher`.
  const switcher = await buildPageSwitcher(
    locale,
    "nav:/admin/online-store/checkout",
    settings.general?.defaultLanguage || "en",
  );

  return (
    <CheckoutBuilder
      switcher={switcher}
      protectionFacts={paymentProtectionFactsFor(settings)}
    />
  );
}
