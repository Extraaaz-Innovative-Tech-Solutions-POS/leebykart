"use client";

import { Suspense, useCallback, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Banknote, LayoutDashboard, Link2 } from "lucide-react";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { UnderlineTabsList, UnderlineTabsTrigger } from "@/components/admin/underline-tabs";
import { AffiliateFactsLine } from "@/components/account/affiliate/affiliate-facts";
import { AffiliateOverview } from "@/components/account/affiliate/affiliate-overview";
import { AffiliateLinks } from "@/components/account/affiliate/affiliate-links";
import { AffiliatePayouts } from "@/components/account/affiliate/affiliate-payouts";
import {
  parseAffiliateTab,
  type AffiliateTab,
  type AffiliateWorkspaceData,
} from "@/components/account/affiliate/affiliate-types";
import { affiliateSetup } from "@/lib/affiliate/account-view";

function TabSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true">
      <Skeleton className="h-32 w-full rounded-xl" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}

/**
 * The approved affiliate's page: the program's terms on one line, then three
 * tabs — Overview (the link to share, what is owed, what is coming), Links
 * (making more of them) and Payouts (how and whether they get paid). The tab
 * lives in `?tab=` so an email or a notification can open the right one, and
 * a reload keeps it.
 */
export function AffiliateWorkspace({
  data,
  onChanged,
}: {
  data: AffiliateWorkspaceData;
  onChanged: () => void;
}) {
  const t = useTranslations("affiliate.account.workspace");
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<AffiliateTab>(() => parseAffiliateTab(searchParams.get("tab")));

  // A link to another tab while this page is already open.
  const queryTab = searchParams.get("tab");
  const [seenQueryTab, setSeenQueryTab] = useState(queryTab);
  if (seenQueryTab !== queryTab) {
    setSeenQueryTab(queryTab);
    setTab(parseAffiliateTab(queryTab));
  }

  const selectTab = useCallback((next: AffiliateTab) => {
    setTab(next);
    const url = new URL(window.location.href);
    if (next === "overview") url.searchParams.delete("tab");
    else url.searchParams.set("tab", next);
    // Next keeps `useSearchParams` in step with this, no server round trip.
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }, []);

  const setup = useMemo(
    () =>
      affiliateSetup({
        payoutMethod: data.payout.method,
        payoutChangePending: data.payout.pending,
        requireTaxInfo: data.requireTaxInfo,
        taxStatus: data.tax.status,
      }),
    [data.payout.method, data.payout.pending, data.requireTaxInfo, data.tax.status],
  );

  return (
    <div className="space-y-6">
      {/* The desktop header carries this line; a phone's identity strip only has the title. */}
      <AffiliateFactsLine
        settings={data.settings}
        currency={data.storeCurrency}
        className="lg:hidden"
      />

      <Tabs
        value={tab}
        onValueChange={(next) => selectTab(parseAffiliateTab(next))}
        className="gap-6"
      >
        <UnderlineTabsList aria-label={t("tabsLabel")}>
          <UnderlineTabsTrigger value="overview" icon={LayoutDashboard}>
            {t("tabs.overview")}
          </UnderlineTabsTrigger>
          <UnderlineTabsTrigger value="links" icon={Link2}>
            {t("tabs.links")}
          </UnderlineTabsTrigger>
          <UnderlineTabsTrigger
            value="payouts"
            icon={Banknote}
            count={setup.open}
            aria-label={setup.open > 0 ? t("tabs.payoutsTodo", { count: setup.open }) : undefined}
          >
            {t("tabs.payouts")}
          </UnderlineTabsTrigger>
        </UnderlineTabsList>

        <TabsContent value="overview">
          <Suspense fallback={<TabSkeleton />}>
            <AffiliateOverview
              data={data}
              setup={setup}
              onOpenPayouts={() => selectTab("payouts")}
            />
          </Suspense>
        </TabsContent>
        <TabsContent value="links">
          <Suspense fallback={<TabSkeleton />}>
            <AffiliateLinks data={data} onChanged={onChanged} />
          </Suspense>
        </TabsContent>
        <TabsContent value="payouts">
          <Suspense fallback={<TabSkeleton />}>
            <AffiliatePayouts data={data} onChanged={onChanged} />
          </Suspense>
        </TabsContent>
      </Tabs>
    </div>
  );
}
