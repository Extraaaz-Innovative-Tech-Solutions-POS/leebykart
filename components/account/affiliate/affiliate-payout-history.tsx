"use client";

import { useLocale, useTranslations } from "next-intl";
import { AffiliateCard, AffiliateChip, STATUS_TONE, usePayoutMethodLabel } from "@/components/account/affiliate/affiliate-ui";
import { formatPolicyAmount } from "@/lib/affiliate/account-view";
import { AFFILIATE_PAYOUT_METHODS, type AffiliatePayoutMethod } from "@/lib/affiliate/payout-methods";
import { formatCurrency } from "@/lib/intl/money";

export interface PayoutHistoryRow {
  _id: string;
  currency: string;
  amount: number;
  bonusAmount?: number;
  method: string;
  status: string;
  createdAt: string;
}

/** The affiliate's own payouts, newest first — never another affiliate's. */
export function AffiliatePayoutHistory({
  rows,
  payoutDay,
  minimum,
  currency,
}: {
  rows: PayoutHistoryRow[];
  payoutDay: number;
  /** The store's minimum payout in `currency`; 0 when it sets none. */
  minimum: number;
  currency: string;
}) {
  const t = useTranslations("affiliate.payouts");
  const th = useTranslations("affiliate.account.workspace.payouts.history");
  const methodLabel = usePayoutMethodLabel();
  const locale = useLocale();

  if (rows.length === 0) {
    return (
      <AffiliateCard title={t("history")}>
        <p className="text-sm leading-5 font-medium">{t("historyEmpty")}</p>
        <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">
          {minimum > 0
            ? th("emptyHint", { day: payoutDay, amount: formatPolicyAmount(minimum, currency, locale) })
            : th("emptyHintNoMinimum", { day: payoutDay })}
        </p>
      </AffiliateCard>
    );
  }

  return (
    <AffiliateCard title={t("history")} flush>
      <ul>
        {rows.map((row) => {
          const method = (AFFILIATE_PAYOUT_METHODS as readonly string[]).includes(row.method)
            ? methodLabel(row.method as AffiliatePayoutMethod)
            : row.method;
          const date = new Date(row.createdAt).toLocaleDateString(locale, {
            month: "short",
            day: "numeric",
            year: "numeric",
          });
          return (
            <li key={row._id} className="flex items-center gap-3 border-t px-5 py-3.5 sm:px-6">
              <div className="min-w-0 flex-1">
                <p className="text-[15px] leading-5 font-semibold tabular-nums">
                  {formatCurrency(row.amount + (row.bonusAmount || 0), row.currency || "USD", locale)}
                </p>
                <p className="truncate text-[13px] leading-5 text-muted-foreground">
                  {date} · {method}
                </p>
              </div>
              <AffiliateChip tone={STATUS_TONE[row.status] ?? "neutral"}>{t(`status.${row.status}`)}</AffiliateChip>
            </li>
          );
        })}
      </ul>
    </AffiliateCard>
  );
}
