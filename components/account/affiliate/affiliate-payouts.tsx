"use client";

import { use } from "react";
import { useResource } from "@/hooks/use-suspense-resource";
import { AffiliatePayoutMethodCard, type PayoutDetailsResponse } from "@/components/account/affiliate/affiliate-payout-method";
import { AffiliatePayoutHistory, type PayoutHistoryRow } from "@/components/account/affiliate/affiliate-payout-history";
import { AffiliateTaxCard } from "@/components/account/affiliate/affiliate-tax-card";
import type { AffiliateWorkspaceData } from "@/components/account/affiliate/affiliate-types";

/**
 * How and whether the affiliate gets paid: the payout method, the tax
 * information when the store asks for it, and the payouts made so far. The
 * forms get the wide column; the history sits beside them.
 */
export function AffiliatePayouts({
  data,
  onChanged,
}: {
  data: AffiliateWorkspaceData;
  onChanged: () => void;
}) {
  // Both start now, so the history is not waiting on the saved details.
  const detailsResource = useResource<PayoutDetailsResponse>("/api/affiliate/payout-details");
  const historyResource = useResource<{ data: PayoutHistoryRow[] }>("/api/affiliate/payouts");
  const details = use(detailsResource.promise).data;
  const rows = use(historyResource.promise).data?.data ?? [];

  const minimum = data.settings.minPayoutByCurrency[data.storeCurrency] ?? 0;

  return (
    <div className="grid items-start gap-5 sm:gap-6 lg:grid-cols-12">
      <div className="space-y-5 sm:space-y-6 lg:col-span-7">
        {details ? (
          <AffiliatePayoutMethodCard
            // A fresh form for a fresh answer: saving changes what the card opens on.
            key={`${details.method}:${details.currency}:${details.pending?.method ?? ""}:${details.pending?.currency ?? ""}`}
            data={data}
            details={details}
            onSaved={async () => {
              await detailsResource.refresh();
              onChanged();
            }}
          />
        ) : null}
        {data.requireTaxInfo ? <AffiliateTaxCard key={data.tax.status} data={data} onSubmitted={onChanged} /> : null}
      </div>
      <div className="lg:col-span-5">
        <AffiliatePayoutHistory
          rows={rows}
          payoutDay={data.settings.payoutDayOfMonth}
          minimum={minimum}
          currency={data.storeCurrency}
        />
      </div>
    </div>
  );
}
