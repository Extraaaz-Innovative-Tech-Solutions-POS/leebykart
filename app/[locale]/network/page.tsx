import { setRequestLocale } from "next-intl/server";
import { NetworkConsole } from "@/components/extraaaz/network-console";
import { requireSignedIn } from "@/lib/extraaaz/portal-guard";

export const metadata = { title: "Partner portal", robots: { index: false } };

export default async function NetworkPortalPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  await requireSignedIn(locale, "/network");
  return (
    <main className="mx-auto w-full max-w-7xl p-4 md:p-8">
      <NetworkConsole />
    </main>
  );
}
