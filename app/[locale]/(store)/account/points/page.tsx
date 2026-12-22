import { redirect } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { connectDB } from "@/lib/db";
import { localeHref } from "@/lib/i18n/locale-routing";
import { loyaltyProgramOn } from "@/lib/loyalty/program";
import { Skeleton } from "@/components/ui/skeleton";
import { ClientSuspense } from "@/components/common/client-suspense";
import { CustomerPoints } from "@/components/account/customer-points";

interface PageProps {
  params: Promise<{ locale: string }>;
}

export default async function AccountPointsPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  // Nothing to show while the store has loyalty switched off: an old link or
  // bookmark lands on the account overview instead.
  await connectDB();
  if (!(await loyaltyProgramOn())) redirect(await localeHref(locale, "/account"));
  const t = await getTranslations("account");
  const title = t.has("points") ? t("points") : "Points";
  const description = t.has("pointsDesc")
    ? t("pointsDesc")
    : "Points you've earned and can spend at checkout.";

  return (
    <div className="space-y-6">
      {/* Desktop only; the mobile identity strip titles this page. */}
      <div className="hidden lg:block">
        <h1 className="text-xl font-bold sm:text-2xl">{title}</h1>
        <p className="text-sm text-muted-foreground sm:text-base">{description}</p>
      </div>

      <ClientSuspense
        fallback={
          <div className="space-y-4" aria-busy="true">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        }
      >
        <CustomerPoints />
      </ClientSuspense>
    </div>
  );
}
