"use client";

import { useLocale, useTranslations } from "next-intl";
import { Clock, CircleX, AlertTriangle, Ban, ChevronDown } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AffiliateStepper } from "@/components/account/affiliate/affiliate-stepper";
import { COUNTRIES } from "@/lib/intl/country-options";
import { cn } from "@/lib/utils";

function countryLabel(code?: string): string {
  if (!code) return "—";
  return COUNTRIES.find((country) => country.value === code.toUpperCase())?.label ?? code;
}

const STATUS_ICON: Record<string, LucideIcon> = {
  pending: Clock,
  rejected: CircleX,
  suspended: AlertTriangle,
  banned: Ban,
};

// One severity ramp, shared by the icon circle and the badge: pending is
// informational, rejected is neutral, suspended is a warning (reversible),
// banned is the only genuinely destructive one (permanent).
const STATUS_ICON_CLASS: Record<string, string> = {
  pending: "bg-blue-100 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300",
  rejected: "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
  suspended: "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  banned: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
};

const STATUS_BADGE_CLASS: Record<string, string> = {
  pending: "border-transparent bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300",
  rejected: "border-transparent bg-slate-100 text-slate-700 dark:bg-slate-500/20 dark:text-slate-300",
  suspended: "border-transparent bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300",
  banned: "border-transparent bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300",
};

export interface AffiliateApplicationSummary {
  channels: Array<{ type: string; url: string }>;
  audienceRange?: string;
  country?: string;
  plan?: string;
  acceptedAt?: string;
}

/** One calm hero card for every non-approved, non-"none" state — pending, rejected, suspended, banned. */
export function AffiliateStatusCard({
  status,
  note,
  application,
}: {
  status: "pending" | "rejected" | "suspended" | "banned";
  note?: string;
  application?: AffiliateApplicationSummary;
}) {
  const t = useTranslations("affiliate.account.status");
  const tApply = useTranslations("affiliate.account.apply");
  const locale = useLocale();
  const Icon = STATUS_ICON[status];

  const appliedDate = application?.acceptedAt
    ? new Date(application.acceptedAt).toLocaleDateString(locale, {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : null;

  return (
    <Card className="mx-auto max-w-xl p-6 text-center sm:p-8">
      <div
        className={cn(
          "mx-auto flex size-14 items-center justify-center rounded-full",
          STATUS_ICON_CLASS[status],
        )}
      >
        <Icon className="size-6" aria-hidden />
      </div>
      <Badge className={cn("mx-auto mt-4", STATUS_BADGE_CLASS[status])}>
        {t(`badge.${status}`)}
      </Badge>
      <h2 className="mt-3 text-xl font-semibold">{t(`title.${status}`)}</h2>
      <p className="mt-2 text-sm text-muted-foreground">
        {status === "pending" && appliedDate ? `${t("submittedOn", { date: appliedDate })} · ` : ""}
        {t(`description.${status}`)}
      </p>

      {note ? (
        <div className="mt-5 rounded-lg border-l-2 border-primary bg-muted/40 p-3.5 text-left text-sm">
          <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {t("noteLabel")}
          </p>
          <p className="mt-1">{note}</p>
        </div>
      ) : null}

      {status === "pending" ? (
        <div className="mt-6 border-t pt-6 text-left">
          <AffiliateStepper
            items={[
              {
                key: "applied",
                label: t("stepApplied"),
                description: appliedDate ?? undefined,
                state: "done",
              },
              {
                key: "review",
                label: t("stepInReview"),
                description: t("stepInReviewDesc"),
                state: "active",
                marker: 2,
              },
              {
                key: "decision",
                label: t("stepDecision"),
                description: t("stepDecisionDesc"),
                state: "todo",
                marker: 3,
              },
            ]}
          />
        </div>
      ) : null}

      {status === "pending" && application ? (
        <details className="group mt-5 rounded-lg border text-left">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 px-4 py-3 text-sm font-medium text-store-link">
            <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" aria-hidden />
            {t("viewSubmitted")}
          </summary>
          <div className="space-y-2.5 border-t px-4 py-3 text-sm">
            <div className="flex items-start justify-between gap-3">
              <span className="shrink-0 text-muted-foreground">{tApply("channelsLabel")}</span>
              <span className="text-right font-medium">
                {application.channels
                  .map((channel) => channel.url)
                  .filter(Boolean)
                  .join(", ") || "—"}
              </span>
            </div>
            <div className="flex items-start justify-between gap-3">
              <span className="shrink-0 text-muted-foreground">{tApply("audienceLabel")}</span>
              <span className="text-right font-medium">
                {application.audienceRange
                  ? tApply(`audienceRanges.${application.audienceRange}`)
                  : "—"}
              </span>
            </div>
            <div className="flex items-start justify-between gap-3">
              <span className="shrink-0 text-muted-foreground">{tApply("countryLabel")}</span>
              <span className="text-right font-medium">{countryLabel(application.country)}</span>
            </div>
            <div className="flex items-start justify-between gap-3">
              <span className="shrink-0 text-muted-foreground">{tApply("planLabel")}</span>
              <span className="max-w-[65%] text-right font-medium">{application.plan || "—"}</span>
            </div>
          </div>
        </details>
      ) : null}
    </Card>
  );
}
