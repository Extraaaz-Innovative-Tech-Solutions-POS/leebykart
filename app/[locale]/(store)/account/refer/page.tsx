import { getTranslations, setRequestLocale } from "next-intl/server";
import { Skeleton } from "@/components/ui/skeleton";
import { ClientSuspense } from "@/components/common/client-suspense";
import { CustomerRefer } from "@/components/account/customer-refer";
import { getRawMessage } from "@/lib/i18n/raw-messages";

interface PageProps {
  params: Promise<{ locale: string }>;
}

export default async function AccountReferPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("account.refer");
  const shareMessageTemplate = getRawMessage(locale, "account.refer.shareMessage");

  return (
    <div className="space-y-6">
      {/* Desktop only; the mobile identity strip titles this page. */}
      <div className="hidden lg:block">
        <h1 className="text-xl font-bold sm:text-2xl">{t("title")}</h1>
        <p className="text-sm text-muted-foreground sm:text-base">{t("pageDescription")}</p>
      </div>

      <ClientSuspense
        fallback={
          <div className="space-y-4" aria-busy="true">
            <Skeleton className="h-40 w-full" />
            <Skeleton className="h-64 w-full" />
          </div>
        }
      >
        <CustomerRefer shareMessageTemplate={shareMessageTemplate} />
      </ClientSuspense>
    </div>
  );
}
