"use client";

import { useTranslations } from "next-intl";
import { Card, CardContent } from "@/components/ui/card";
import { useSuspenseResource } from "@/hooks/use-suspense-resource";
import { AffiliateApplicationForm } from "@/components/account/affiliate/affiliate-application-form";
import { AffiliateStatusCard } from "@/components/account/affiliate/affiliate-status-card";
import { AffiliateWorkspace } from "@/components/account/affiliate/affiliate-workspace";
import type {
  AffiliateMeResponse,
  AffiliatePayoutState,
  AffiliateWorkspaceData,
} from "@/components/account/affiliate/affiliate-types";
import type { AffiliatePayoutMethod } from "@/lib/affiliate/payout-methods";

/** Settles the optional answers of an approved affiliate's `me`, so the page below never branches on a missing one. */
function toWorkspaceData(data: AffiliateMeResponse): AffiliateWorkspaceData {
  const payout = data.affiliate?.payout;
  const payoutState: AffiliatePayoutState = {
    method: (payout?.method as AffiliatePayoutMethod | null | undefined) ?? null,
    currency: payout?.currency ?? null,
    pending: Boolean(payout?.pending),
  };
  return {
    settings: data.settings,
    requireTaxInfo: Boolean(data.requireTaxInfo),
    storeCurrency: data.storeCurrency ?? "USD",
    payout: payoutState,
    tax: data.affiliate?.tax ?? { status: "not_submitted" },
    mainCode: data.mainCode ?? null,
    campaignCodes: data.campaignCodes ?? [],
    maxCampaignCodes: data.maxCampaignCodes ?? 5,
    coupon: data.coupon ?? null,
    affiliateCoupon: data.affiliateCoupon ?? { enabled: false, percent: 0 },
  };
}

/**
 * Low-density, three states (spec): not applied (the form), pending /
 * rejected / suspended / banned (one calm status card — rejected also gets
 * the form back, so a re-application needs no extra click), and approved
 * (the affiliate's own workspace: overview, links, payouts).
 */
export function AccountAffiliate() {
  const t = useTranslations("affiliate.account");
  const { data, refresh } = useSuspenseResource<AffiliateMeResponse>("/api/affiliate/me");

  if (!data) return null;

  if (data.status === "none") {
    if (!data.programOpen) {
      return (
        <Card>
          <CardContent className="p-6 text-center text-sm text-muted-foreground sm:p-8">
            {t("programClosed")}
          </CardContent>
        </Card>
      );
    }
    return <AffiliateApplicationForm onSubmitted={refresh} settings={data.settings} />;
  }

  if (data.status === "approved") {
    return <AffiliateWorkspace data={toWorkspaceData(data)} onChanged={refresh} />;
  }

  return (
    <div className="space-y-6">
      <AffiliateStatusCard
        status={data.status}
        note={data.affiliate?.review?.note}
        application={data.status === "pending" ? data.affiliate?.application : undefined}
      />
      {data.status === "rejected" && data.programOpen ? (
        <AffiliateApplicationForm
          onSubmitted={refresh}
          settings={data.settings}
          mode="reapply"
          cooldownUntil={data.affiliate?.review?.retryAt}
          initial={data.affiliate?.application}
        />
      ) : null}
    </div>
  );
}
