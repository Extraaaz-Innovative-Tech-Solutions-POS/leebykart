import { getTranslations, setRequestLocale } from "next-intl/server";
import { Skeleton } from "@/components/ui/skeleton";
import { ClientSuspense } from "@/components/common/client-suspense";
import { AccountAffiliate } from "@/components/account/affiliate/account-affiliate";
import { AffiliateSubtitle } from "@/components/account/affiliate/affiliate-facts";

interface PageProps {
  params: Promise<{ locale: string }>;
}

export default async function AccountAffiliatePage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("affiliate.account");

  return (
    <div className="space-y-6">
      {/* Desktop only; the mobile identity strip titles this page. */}
      <div className="hidden lg:block">
        <h1 className="text-xl font-bold sm:text-2xl">{t("title")}</h1>
        <AffiliateSubtitle />
      </div>

      <ClientSuspense
        fallback={
          <div className="space-y-4" aria-busy="true">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        }
      >
        <AccountAffiliate />
      </ClientSuspense>
    </div>
  );
}
