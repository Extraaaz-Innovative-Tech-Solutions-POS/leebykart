"use client";

import { Fragment, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Skeleton } from "@/components/ui/skeleton";
import { ClientSuspense } from "@/components/common/client-suspense";
import { useSuspenseResource } from "@/hooks/use-suspense-resource";
import { AffiliateHowItWorksDialog } from "@/components/account/affiliate/affiliate-how-it-works";
import type {
  AffiliateMeResponse,
  AffiliateProgramSettings,
} from "@/components/account/affiliate/affiliate-types";
import { cn } from "@/lib/utils";
import { formatPolicyAmount } from "@/lib/affiliate/account-view";

/**
 * The program's terms in one line — the rate, how long a click counts, when
 * payouts run and the smallest one — read from the store's real settings, with
 * a way into the three steps from a sale to a payout. It stands where a
 * generic subtitle used to.
 */
export function AffiliateFactsLine({
  settings,
  currency,
  className,
}: {
  settings: AffiliateProgramSettings;
  currency: string;
  className?: string;
}) {
  const t = useTranslations("affiliate.account.workspace.facts");
  const locale = useLocale();
  const [howOpen, setHowOpen] = useState(false);

  const minimum = settings.minPayoutByCurrency[currency] ?? 0;
  const facts: Array<{ key: string; text: string; hideOnPhone?: boolean }> = [
    { key: "rate", text: t("rate", { rate: settings.platformRate }) },
    // The line wraps to a third row on a phone with this one in it.
    { key: "window", text: t("window", { days: settings.attributionWindowDays }), hideOnPhone: true },
    { key: "payoutDay", text: t("payoutDay", { day: settings.payoutDayOfMonth }) },
  ];
  if (minimum > 0) {
    facts.push({ key: "minimum", text: t("minimum", { amount: formatPolicyAmount(minimum, currency, locale) }) });
  }

  return (
    <p className={cn("text-[13px] leading-5 text-muted-foreground sm:text-sm sm:leading-[22px]", className)}>
      {facts.map((fact, index) => (
        <Fragment key={fact.key}>
          {index > 0 ? (
            <span aria-hidden className={cn("mx-1.5", fact.hideOnPhone && "hidden sm:inline")}>
              ·
            </span>
          ) : null}
          <span className={cn(fact.hideOnPhone && "hidden sm:inline")}>{fact.text}</span>
        </Fragment>
      ))}
      <span aria-hidden className="mx-1.5">
        ·
      </span>
      <button
        type="button"
        onClick={() => setHowOpen(true)}
        className="inline-block cursor-pointer py-2.5 font-medium text-store-link hover:underline sm:py-0"
      >
        {t("how")}
      </button>
      <AffiliateHowItWorksDialog
        open={howOpen}
        onOpenChange={setHowOpen}
        payoutDay={settings.payoutDayOfMonth}
        minimum={minimum}
        currency={currency}
      />
    </p>
  );
}

function SubtitleContent() {
  const t = useTranslations("affiliate.account");
  const { data } = useSuspenseResource<AffiliateMeResponse>("/api/affiliate/me");

  if (data?.status === "approved") {
    return (
      <AffiliateFactsLine settings={data.settings} currency={data.storeCurrency ?? "USD"} />
    );
  }
  return <p className="text-sm text-muted-foreground sm:text-base">{t("subtitle")}</p>;
}

/**
 * The page header's line under "Affiliate". Reads the same `/api/affiliate/me`
 * the page does (one request, shared), so an approved affiliate sees their
 * program's terms there and everyone else the plain description.
 */
export function AffiliateSubtitle() {
  return (
    <ClientSuspense fallback={<Skeleton className="mt-1 h-5 w-72 max-w-full" />}>
      <SubtitleContent />
    </ClientSuspense>
  );
}
