import type { Metadata } from "next";
import { ArrowLeft, CheckCircle2, XCircle } from "lucide-react";
import { setRequestLocale } from "next-intl/server";
import { type Locale } from "@/config/i18n.config";
import { getSettings } from "@/models/settings.model";
import { RiderTopUpReturnRedirect } from "@/components/store/rider-top-up-return";
import { riderTopUpAppUrl } from "@/lib/payments/rider-top-up-return";
import { resolveMobileAppSettings } from "@/lib/settings/mobile-app";

/**
 * Where a payment gateway ends a rider's top-up. The Rider app opens the
 * gateway in an in-app browser and waits for `<scheme>://top-up`, so this page
 * sends the browser there and shows a "Return to the app" link in case it
 * could not. It credits nothing: the app asks the API where the top-up stands,
 * and the gateway's webhook posts it either way.
 */

export const metadata: Metadata = {
  title: "Return to the app",
  robots: { index: false, follow: false },
};

interface PageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export default async function RiderTopUpReturnPage({ params, searchParams }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale as Locale);
  const query = await searchParams;
  const settings = await getSettings();

  const outcome = first(query.outcome) === "cancelled" ? "cancelled" : "paid";
  const appUrl = riderTopUpAppUrl({
    scheme: resolveMobileAppSettings(settings.mobileApp).rider.scheme,
    id: first(query.id),
    outcome,
  });
  const Icon = outcome === "cancelled" ? XCircle : CheckCircle2;

  return (
    <div className="container mx-auto max-w-lg px-4 py-12 sm:py-16">
      {appUrl ? <RiderTopUpReturnRedirect href={appUrl} /> : null}
      <div className="rounded-2xl border bg-card p-6 text-center sm:p-8">
        <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-muted">
          <Icon className="h-5 w-5 text-muted-foreground" aria-hidden />
        </div>
        <h1 className="mt-4 text-xl font-semibold">
          {outcome === "cancelled" ? "Top-up cancelled" : "Thanks, your payment is being confirmed"}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          {outcome === "cancelled"
            ? "Nothing was taken. Go back to the app to try again."
            : "Go back to the app to see your balance. It updates as soon as the payment is confirmed."}
        </p>
        {appUrl ? (
          <a
            href={appUrl}
            className="mt-6 inline-flex h-11 items-center justify-center gap-2 rounded-full bg-primary px-6 text-sm font-medium text-primary-foreground"
          >
            <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden />
            Return to the app
          </a>
        ) : (
          <p className="mt-6 text-sm font-medium">You can close this page and return to the app.</p>
        )}
      </div>
    </div>
  );
}
