"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Coins, CreditCard, Landmark, Mail, Smartphone, Wallet } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { toast } from "@/components/ui/toast-notification";
import { AffiliateCard, AffiliateChip, usePayoutMethodLabel } from "@/components/account/affiliate/affiliate-ui";
import type { AffiliateWorkspaceData } from "@/components/account/affiliate/affiliate-types";
import { AFFILIATE_PAYOUT_METHODS, isWalletPayoutMethod, type AffiliatePayoutMethod } from "@/lib/affiliate/payout-methods";
import { cn } from "@/lib/utils";

export interface PayoutDetailsResponse {
  method: AffiliatePayoutMethod | null;
  currency: string | null;
  /** Just enough to recognise the saved account; never the account itself. */
  summary?: { accountLast4?: string; email?: string };
  /** A change whose emailed link can still be opened. */
  pending: { method: AffiliatePayoutMethod | null; currency: string | null } | null;
}

const METHOD_ICONS: Record<AffiliatePayoutMethod, LucideIcon> = {
  bank: Landmark,
  paypal: Wallet,
  store_credit: Coins,
  stripe: CreditCard,
  razorpay: CreditCard,
  paystack: CreditCard,
  pesapal: Wallet,
  iotec: Smartphone,
  orange_money: Smartphone,
  mtn_momo: Smartphone,
  sslcommerz: CreditCard,
  bkash: Smartphone,
  paymate: Smartphone,
};

/** Loose on purpose — the server has the final word; this only keeps an obvious typo from being sent. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** The same rule the server checks a wallet number against (lib/affiliate/payout-details.ts). */
const WALLET_PATTERN = /^\+?\d[\d\s-]{5,30}$/;

type FieldName = "accountName" | "accountNumber" | "bank" | "branch" | "routingOrSwift" | "email" | "number" | "account";
type Field = { name: FieldName; label: string; required: boolean; type?: string };

const BANK_FIELDS: Field[] = [
  { name: "accountName", label: "accountName", required: true },
  { name: "accountNumber", label: "accountNumber", required: true },
  { name: "bank", label: "bankName", required: true },
  { name: "branch", label: "branch", required: false },
  { name: "routingOrSwift", label: "routingOrSwift", required: false },
];
const PAYPAL_FIELDS: Field[] = [{ name: "email", label: "paypalEmail", required: true, type: "email" }];
const WALLET_FIELDS: Field[] = [{ name: "number", label: "walletNumber", required: true, type: "tel" }];
const GATEWAY_ACCOUNT_FIELDS: Field[] = [
  { name: "accountName", label: "accountName", required: true },
  { name: "account", label: "gatewayAccount", required: true },
];

/**
 * The details each method needs: bank asks for the account, PayPal for an
 * address, a wallet (bKash, MTN MoMo) for its number, any other gateway for
 * the account on it, store credit for nothing.
 */
function fieldsFor(method: AffiliatePayoutMethod): Field[] {
  if (method === "bank") return BANK_FIELDS;
  if (method === "paypal") return PAYPAL_FIELDS;
  if (method === "store_credit") return [];
  if (isWalletPayoutMethod(method)) return WALLET_FIELDS;
  return GATEWAY_ACCOUNT_FIELDS;
}

function MethodOption({
  method,
  checked,
  bonus,
  onSelect,
}: {
  method: AffiliatePayoutMethod;
  checked: boolean;
  bonus: number;
  onSelect: () => void;
}) {
  const tm = useTranslations("affiliate.account.workspace.payouts.method");
  const methodLabel = usePayoutMethodLabel();
  const Icon = METHOD_ICONS[method];

  return (
    <label
      className={cn(
        "relative flex cursor-pointer items-center gap-3 rounded-xl border-[1.5px] p-3.5 transition-colors sm:flex-col sm:items-start sm:gap-2.5",
        "has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/40",
        checked ? "border-primary bg-primary/5" : "border-border bg-background hover:bg-accent/50",
      )}
    >
      <input
        type="radio"
        name="affiliate-payout-method"
        value={method}
        checked={checked}
        onChange={onSelect}
        className="absolute end-3.5 top-1/2 size-4 -translate-y-1/2 accent-primary sm:top-3.5 sm:translate-y-0"
      />
      <span
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-[10px]",
          checked ? "bg-primary/10 text-store-link" : "bg-muted text-muted-foreground",
        )}
      >
        <Icon className="size-[18px]" aria-hidden />
      </span>
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 pe-8 text-sm leading-5 font-medium sm:pe-0">
        {methodLabel(method)}
        {method === "store_credit" && bonus > 0 ? (
          <AffiliateChip tone="success" className="h-5 px-2 text-[11px]">
            {tm("bonus", { percent: bonus })}
          </AffiliateChip>
        ) : null}
      </span>
    </label>
  );
}

/**
 * How the affiliate is paid. Set, it is one line with a way to change it;
 * unset, or being changed, it is the whole form. A change is saved as pending
 * and takes effect once its emailed link is opened (lib/affiliate/payout-details.ts),
 * so the card says so while one waits instead of looking unsaved.
 */
export function AffiliatePayoutMethodCard({
  data,
  details,
  onSaved,
}: {
  data: AffiliateWorkspaceData;
  details: PayoutDetailsResponse;
  /** Resolves once the new answer is in, so the form never gives way to an empty card. */
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations("affiliate.payouts");
  const tm = useTranslations("affiliate.account.workspace.payouts.method");
  const methodLabel = usePayoutMethodLabel();

  const available = AFFILIATE_PAYOUT_METHODS.filter((method) => data.settings.payoutMethods.includes(method));
  const bonus = data.settings.creditBonusPercent;
  const currencies = [
    ...new Set(
      [details.currency, data.storeCurrency, ...Object.keys(data.settings.minPayoutByCurrency)].filter(
        (code): code is string => Boolean(code),
      ),
    ),
  ];

  const hasMethod = Boolean(details.method);
  const [editing, setEditing] = useState(!hasMethod && !details.pending);
  const [method, setMethod] = useState<AffiliatePayoutMethod>(
    details.pending?.method ?? details.method ?? available[0] ?? "bank",
  );
  const [currency, setCurrency] = useState(details.pending?.currency ?? details.currency ?? data.storeCurrency);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const required = fieldsFor(method).filter((field) => field.required);
  const complete = required.every((field) => {
    const value = (fields[field.name] ?? "").trim();
    if (field.type === "email") return EMAIL_PATTERN.test(value);
    if (field.type === "tel") return WALLET_PATTERN.test(value);
    return value.length > 0;
  });

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      const response = await fetch("/api/affiliate/payout-details", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          method,
          currency,
          details: method === "store_credit" ? undefined : fields,
        }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.success) {
        // "Validation failed: email" is for a developer; the form already caught what a person can fix.
        setError(json?.code === "VALIDATION_ERROR" ? tm("saveFailed") : json?.message || json?.error || tm("saveFailed"));
        return;
      }
      toast.success(t("saved"));
      setFields({});
      await onSaved();
      setEditing(false);
    } catch {
      setError(tm("saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  const openForm = () => {
    setMethod(details.method ?? available[0] ?? "bank");
    setCurrency(details.currency ?? data.storeCurrency);
    setFields({});
    setError(null);
    setEditing(true);
  };

  if (!editing) {
    const SummaryIcon = details.method ? METHOD_ICONS[details.method] : null;
    const pendingText = details.pending
      ? tm(hasMethod ? "awaitingChange" : "awaitingFirst", {
          method: details.pending.method ? methodLabel(details.pending.method) : "",
          currency: details.pending.currency ?? "",
        })
      : null;
    const tail = details.summary?.accountLast4
      ? tm("accountLast4", { tail: `•••• ${details.summary.accountLast4}` })
      : details.summary?.email;

    return (
      <AffiliateCard
        title={tm("title")}
        action={
          <div className="flex items-center gap-3">
            {hasMethod ? <AffiliateChip tone="success">{tm("active")}</AffiliateChip> : null}
            <Button type="button" variant="outline" className="h-11 sm:h-9" onClick={openForm}>
              {tm("change")}
            </Button>
          </div>
        }
      >
        {details.method && SummaryIcon ? (
          <div className="flex items-center gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-primary/10 text-store-link">
              <SummaryIcon className="size-[18px]" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="text-sm leading-5 font-semibold">
                {[methodLabel(details.method), details.currency].filter(Boolean).join(" · ")}
              </p>
              <p className="truncate text-[13px] leading-5 text-muted-foreground">
                {details.method === "store_credit" ? tm("storeCreditSummary", { percent: bonus }) : tail}
              </p>
            </div>
          </div>
        ) : null}
        {pendingText ? (
          <div
            className={cn(
              "flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-[13px] leading-5 text-amber-800",
              "dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300",
              hasMethod && "mt-4",
            )}
          >
            <Mail className="mt-0.5 size-4 shrink-0" aria-hidden />
            <p>
              <b className="font-semibold">{t("pendingLabel")}</b>
              <br />
              {pendingText}
            </p>
          </div>
        ) : null}
      </AffiliateCard>
    );
  }

  return (
    <AffiliateCard
      title={tm("title")}
      description={t("detailsDesc")}
      action={!hasMethod ? <AffiliateChip tone="pending">{tm("required")}</AffiliateChip> : null}
    >
      <div
        role="radiogroup"
        aria-label={tm("title")}
        className="grid grid-cols-1 gap-3 sm:grid-cols-[repeat(auto-fit,minmax(150px,1fr))]"
      >
        {available.map((value) => (
          <MethodOption
            key={value}
            method={value}
            checked={method === value}
            bonus={bonus}
            onSelect={() => setMethod(value)}
          />
        ))}
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="payout-currency">{t("currency")}</Label>
          <NativeSelect
            id="payout-currency"
            value={currency}
            onChange={(event) => setCurrency(event.target.value)}
            className="h-11 w-full sm:h-10"
          >
            {currencies.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </NativeSelect>
        </div>
        {fieldsFor(method).map((field) => (
          <div key={field.name} className="space-y-1.5">
            <Label htmlFor={`payout-${field.name}`}>{t(field.label)}</Label>
            <Input
              id={`payout-${field.name}`}
              type={field.type ?? "text"}
              value={fields[field.name] ?? ""}
              autoComplete="off"
              onChange={(event) => setFields((previous) => ({ ...previous, [field.name]: event.target.value }))}
              className="h-11 sm:h-10"
            />
          </div>
        ))}
      </div>
      {method === "store_credit" ? (
        <p className="mt-4 text-[13px] leading-5 text-muted-foreground">
          {tm("storeCreditSummary", { percent: bonus })}
        </p>
      ) : null}

      {error ? <p className="mt-4 text-sm text-destructive">{error}</p> : null}

      <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-3">
        <Button
          type="button"
          size="lg"
          className="h-11 w-full sm:h-10 sm:w-auto"
          onClick={submit}
          disabled={saving || !complete || available.length === 0}
        >
          {tm("saveAndConfirm")}
        </Button>
        {hasMethod || details.pending ? (
          <Button type="button" variant="ghost" className="h-11 sm:h-10" onClick={() => setEditing(false)}>
            {tm("cancel")}
          </Button>
        ) : null}
        <p className="flex items-center gap-2 text-xs leading-[18px] text-muted-foreground">
          <Mail className="size-3.5 shrink-0" aria-hidden />
          {tm("emailNote")}
        </p>
      </div>
    </AffiliateCard>
  );
}
