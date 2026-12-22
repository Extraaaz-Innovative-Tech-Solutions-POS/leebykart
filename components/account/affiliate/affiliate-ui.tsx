"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { toast } from "@/components/ui/toast-notification";
import type { AffiliatePayoutMethod } from "@/lib/affiliate/payout-methods";
import { CHECKOUT_GATEWAY_LABELS } from "@/lib/payments/checkout-gateway-ids";
import { cn } from "@/lib/utils";

/**
 * The few pieces every tab of the approved affiliate page shares, so a card,
 * a status chip and a copy button look and behave the same wherever they
 * appear.
 */

export type ChipTone = "neutral" | "pending" | "success" | "info" | "muted" | "danger";

const CHIP_TONES: Record<ChipTone, string> = {
  neutral: "bg-muted text-foreground",
  pending: "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300",
  success: "bg-green-100 text-green-800 dark:bg-green-500/20 dark:text-green-300",
  info: "bg-blue-100 text-blue-800 dark:bg-blue-500/20 dark:text-blue-300",
  muted: "bg-slate-100 text-slate-700 dark:bg-slate-500/20 dark:text-slate-300",
  danger: "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300",
};

/** Which chip a commission or payout status wears. */
export const STATUS_TONE: Record<string, ChipTone> = {
  pending: "pending",
  approved: "success",
  paid: "info",
  reversed: "muted",
  rejected: "danger",
  draft: "pending",
  processing: "pending",
  failed: "danger",
  cancelled: "muted",
  returned: "danger",
};

export function AffiliateChip({
  tone = "neutral",
  className,
  children,
}: {
  tone?: ChipTone;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-[22px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-medium",
        CHIP_TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/**
 * One card: a heading with an optional line under it and an action beside it,
 * then the body. `flush` lets the body run edge to edge, for a list whose rows
 * carry their own padding.
 */
export function AffiliateCard({
  title,
  description,
  action,
  flush = false,
  className,
  id,
  children,
}: {
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  flush?: boolean;
  className?: string;
  id?: string;
  children?: ReactNode;
}) {
  const header = title ? (
    <div
      className={cn(
        // A heading with a line under it hangs from the top; a bare one sits level with its button or chip.
        "flex justify-between gap-4",
        description ? "items-start" : "items-center",
        flush && "px-5 pt-5 pb-3 sm:px-6",
      )}
    >
      <div className="min-w-0">
        <h2 className="text-base leading-6 font-semibold">{title}</h2>
        {description ? (
          <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  ) : null;

  return (
    <Card id={id} className={cn("gap-0 overflow-hidden py-0", className)}>
      {flush ? (
        <>
          {header}
          {children}
        </>
      ) : (
        <div className="p-5 sm:p-6">
          {header}
          {children ? <div className={cn(header && "mt-5")}>{children}</div> : null}
        </div>
      )}
    </Card>
  );
}

/** A small set of mutually exclusive choices: the time range, the kind of link. */
export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  label,
  fullWidthOnMobile = false,
  className,
}: {
  value: T;
  onChange: (next: T) => void;
  options: Array<{ value: T; label: string }>;
  label: string;
  /** Spread across the row on a phone, where a thumb needs the room. */
  fullWidthOnMobile?: boolean;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "inline-flex rounded-lg border p-0.5",
        fullWidthOnMobile && "flex w-full sm:inline-flex sm:w-auto",
        className,
      )}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={cn(
              "h-10 cursor-pointer rounded-md px-3 text-[13px] leading-none font-medium transition-colors sm:h-7 sm:text-xs",
              fullWidthOnMobile && "flex-1 sm:flex-none",
              "outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40",
              active
                ? "bg-primary text-primary-foreground"
                : "text-foreground hover:bg-accent",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/** How long a button keeps saying "Copied" before it goes back to its label. */
const COPIED_MS = 1600;

/** Copies `value`; `copied` is true for a moment afterwards. A refusal (no clipboard, no permission) is a toast. */
export function useCopy(value: string) {
  const t = useTranslations("affiliate.account.approved");
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const copy = async () => {
    try {
      if (!navigator.clipboard) throw new Error("no clipboard");
      await navigator.clipboard.writeText(value);
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), COPIED_MS);
    } catch {
      toast.error(t("copyFailed"));
    }
  };

  return { copied, copy };
}

export function CopyButton({
  value,
  label,
  variant = "outline",
  size = "sm",
  className,
}: {
  value: string;
  label: string;
  variant?: "default" | "outline" | "ghost";
  size?: "default" | "sm" | "lg";
  className?: string;
}) {
  const t = useTranslations("affiliate.account.workspace.link");
  const { copied, copy } = useCopy(value);
  const Icon = copied ? Check : Copy;

  return (
    <Button type="button" variant={variant} size={size} className={className} onClick={copy}>
      <Icon aria-hidden />
      {copied ? t("copied") : label}
      <span role="status" className="sr-only">
        {copied ? t("copied") : ""}
      </span>
    </Button>
  );
}

/**
 * The name of a payout method as the page says it — store credit without its
 * bonus, which the form spells out; a gateway by its own name.
 */
export function usePayoutMethodLabel() {
  const t = useTranslations("affiliate.payouts");
  const tw = useTranslations("affiliate.account.workspace.payouts.method");
  return (method: AffiliatePayoutMethod) =>
    method === "bank"
      ? t("methodBank")
      : method === "paypal"
        ? t("methodPaypal")
        : method === "store_credit"
          ? tw("storeCredit")
          : CHECKOUT_GATEWAY_LABELS[method];
}
