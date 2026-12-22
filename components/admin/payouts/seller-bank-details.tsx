"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Check, Copy, Eye } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface SellerBankDetails {
  accountName?: string;
  accountNumber?: string;
  bankName?: string;
  routingNumber?: string;
  swiftCode?: string;
}

/** One line of a payee's details. `secret` lines stay masked until asked for. */
export interface PayeeDetailRow {
  key: string;
  label: string;
  value?: string;
  secret?: boolean;
}

/**
 * The API masks payee details for staff without the payouts permission
 * (lib/affiliate/payout-details.ts `maskPayoutDetails`). Such a value has
 * nothing more to reveal, and copying it would copy the mask.
 */
const isMaskedValue = (value: string) => value.startsWith("••••");

/**
 * Where a payout is sent. Payouts are paid by hand, so the admin needs the
 * account in front of them — on the payout, not three screens away in the
 * payee's settings. Secret lines stay masked until asked for.
 */
export function PayeeDetailsBlock({
  rows,
  caption,
  missing,
}: {
  rows: PayeeDetailRow[];
  /** Shown beside the title — how the money goes, when the payee chose it. */
  caption?: string;
  /** Said instead when there is nothing to send to. */
  missing: string;
}) {
  const t = useTranslations("admin.payoutsPage.sendTo");
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const shown = rows.filter((row) => row.value?.trim());
  const title = (
    <>
      {t("title")}
      {caption ? <span className="font-normal text-muted-foreground"> · {caption}</span> : null}
    </>
  );

  if (shown.length === 0) {
    return (
      <div className="rounded-lg border border-dashed p-3 text-sm">
        <p className="font-medium">{title}</p>
        <p className="text-muted-foreground">{missing}</p>
      </div>
    );
  }

  const copy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      window.setTimeout(() => setCopied((current) => (current === key ? null : current)), 1500);
    } catch {
      // Clipboard refused (an insecure origin): the value is on screen to copy by hand.
    }
  };

  return (
    <div className="rounded-lg border p-3 text-sm">
      <p className="mb-2 font-medium">{title}</p>
      <dl className="space-y-1.5">
        {shown.map((row) => {
          const value = row.value!.trim();
          const masked = isMaskedValue(value);
          const hidden = row.secret && !revealed && !masked;
          return (
            <div key={row.key} className="flex min-w-0 items-center justify-between gap-3">
              <dt className="shrink-0 text-muted-foreground">{row.label}</dt>
              <dd className="flex min-w-0 items-center gap-1">
                <span className="truncate font-mono tabular-nums">
                  {hidden ? (value.length > 4 ? `•••• ${value.slice(-4)}` : value) : value}
                </span>
                {masked ? null : hidden ? (
                  <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label={t("showField", { field: row.label })} onClick={() => setRevealed(true)}>
                    <Eye className="h-3.5 w-3.5" />
                  </Button>
                ) : (
                  <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label={t("copy", { field: row.label })} onClick={() => void copy(row.key, value)}>
                    {copied === row.key ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  </Button>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}

/** A seller's bank account as the payout's "Send to" block. */
export function SellerBankDetailsBlock({ details }: { details?: SellerBankDetails | null }) {
  const t = useTranslations("admin.payoutsPage.sendTo");
  // Name and number together, or nothing: either alone is not an account to pay.
  const hasAccount = Boolean(details?.accountName?.trim() && details?.accountNumber?.trim());
  const rows: PayeeDetailRow[] = hasAccount
    ? [
        { key: "accountName", label: t("accountName"), value: details?.accountName },
        { key: "accountNumber", label: t("accountNumber"), value: details?.accountNumber, secret: true },
        { key: "bankName", label: t("bankName"), value: details?.bankName },
        { key: "routingNumber", label: t("routingNumber"), value: details?.routingNumber },
        { key: "swiftCode", label: t("swiftCode"), value: details?.swiftCode },
      ]
    : [];
  return <PayeeDetailsBlock rows={rows} missing={t("missing")} />;
}
