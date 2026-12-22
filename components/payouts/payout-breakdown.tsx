"use client";
import { useTranslations } from "next-intl";
import { formatCurrency } from "@/lib/intl/money";

export function PayoutBreakdown({ breakdown, currency }: { breakdown: Record<string, number>; currency: string }) {
  const t = useTranslations("finance.reliability");
  const rows: Array<[string, number]> = [
    // What a seller who funds loyalty points bears of them comes off the
    // earnings first, before any of the corrections below; what a later refund
    // gave back of it, on sales an earlier payout carried, is added back.
    ["eligibleEarnings", 1], ["loyaltyFunding", -1], ["loyaltyFundingReturned", 1], ["recoveryDeducted", -1], ["recoveryReturned", 1],
    ["reserveHeld", -1], ["reserveReleased", 1], ["reserveCreditDeducted", -1], ["reserveCreditReturned", 1],
    ["commissionOffset", -1], ["commissionCredit", 1],
    // The vendor's own affiliate-fee commitment (P3-1/P3-2), netted the
    // same way the regular cash-sale commission just above is.
    ["affiliateFeeOffset", -1],
  ];
  return <dl className="rounded-lg border p-4 space-y-2" aria-label={t("breakdown")}>
    {rows.filter(([key]) => breakdown[key] !== 0 && breakdown[key] !== undefined).map(([key, sign]) =>
      <div key={key} className="flex justify-between gap-4 text-sm"><dt>{t(key)}</dt><dd className="tabular-nums">{formatCurrency(breakdown[key] * sign, currency)}</dd></div>)}
    <div className="flex justify-between gap-4 border-t pt-2 font-semibold"><dt>{t("netAmount")}</dt><dd>{formatCurrency(breakdown.netAmount, currency)}</dd></div>
  </dl>;
}
