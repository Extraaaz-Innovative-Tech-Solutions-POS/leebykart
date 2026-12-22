"use client";

import { Suspense, use, useDeferredValue, useEffect, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import QRCode from "qrcode";
import type { LucideIcon } from "lucide-react";
import {
  AlertCircle,
  Banknote,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Info,
  QrCode,
  Share2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useClientValue } from "@/hooks/use-client-value";
import { useResource, useSuspenseResource } from "@/hooks/use-suspense-resource";
import {
  AffiliateCard,
  AffiliateChip,
  CopyButton,
  SegmentedControl,
  STATUS_TONE,
  usePayoutMethodLabel,
} from "@/components/account/affiliate/affiliate-ui";
import { AffiliateHowItWorksCard } from "@/components/account/affiliate/affiliate-how-it-works";
import type { AffiliateWorkspaceData } from "@/components/account/affiliate/affiliate-types";
import {
  formatPolicyAmount,
  payoutOutlook,
  type AffiliateSetup,
  type PayoutOutlook,
  type SetupItem,
} from "@/lib/affiliate/account-view";
import { formatCurrency } from "@/lib/intl/money";
import { cn } from "@/lib/utils";

type DashboardWindow = "30d" | "90d" | "all";

interface CommissionRow {
  orderLast4: string;
  date: string;
  amount: number;
  currency: string;
  status: string;
  holdUntil: string | null;
}

interface DashboardData {
  hasAffiliate: boolean;
  currency: string;
  pending: number;
  approved: number;
  paid: number;
  clicks: number;
  orders: number;
  conversionRate: number;
  commissions: CommissionRow[];
}

interface PayoutRow {
  _id: string;
  currency: string;
  amount: number;
  bonusAmount?: number;
  status: string;
}

/** The latest commissions listed before "Show all". */
const COMMISSIONS_SHOWN = 5;

const DASHBOARD_URL = "/api/affiliate/dashboard?window=30d";

/** `Nov 5` — a payout day is a UTC day (nextPayoutDate), so it is formatted as one. */
function shortDate(date: Date, locale: string): string {
  return new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone: "UTC" }).format(date);
}

/** The phone's own share sheet, where the browser has one. */
function useCanShare() {
  return useClientValue(() => typeof navigator.share === "function", false);
}

function QrDialog({ link, code, open, onOpenChange }: { link: string; code: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("affiliate.account.approved");
  const [dataUrl, setDataUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    QRCode.toDataURL(link).then((url) => {
      if (!cancelled) setDataUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [open, link]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xs">
        <DialogHeader>
          <DialogTitle>{t("qrTitle")}</DialogTitle>
          <DialogDescription className="sr-only">{code}</DialogDescription>
        </DialogHeader>
        <div className="flex justify-center p-4">
          {dataUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={dataUrl} alt={code} className="h-56 w-56" />
          ) : (
            <div className="h-56 w-56 animate-pulse rounded-md bg-muted" />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** The one thing an affiliate comes here to do: copy the link. It leads the page. */
function LinkHero({ mainCode }: { mainCode: NonNullable<AffiliateWorkspaceData["mainCode"]> }) {
  const t = useTranslations("affiliate.account.approved");
  const tl = useTranslations("affiliate.account.workspace.link");
  const [qrOpen, setQrOpen] = useState(false);
  const canShare = useCanShare();

  return (
    <AffiliateCard>
      <div className="flex flex-wrap items-end gap-x-8 gap-y-5">
        <div>
          <p className="mb-1.5 text-[13px] leading-5 text-muted-foreground">{t("yourCode")}</p>
          <p className="inline-block rounded-[10px] bg-primary/10 px-3.5 py-2 font-mono text-xl leading-7 font-bold tracking-[0.04em] text-store-link">
            {mainCode.code}
          </p>
        </div>
        {/* Wide enough for the whole link: below this the code sits above it instead of beside it. */}
        <div className="min-w-0 flex-[1_1_560px]">
          <p className="mb-1.5 text-[13px] leading-5 text-muted-foreground">{tl("shareLabel")}</p>
          <div className="flex flex-wrap gap-2">
            <Input
              readOnly
              value={mainCode.shareLink}
              aria-label={tl("shareLabel")}
              onFocus={(event) => event.currentTarget.select()}
              className="h-11 min-w-0 flex-[1_1_260px] bg-muted/40 font-mono text-[13px] sm:h-10"
            />
            <div className="flex w-full gap-2 sm:w-auto">
              <CopyButton
                value={mainCode.shareLink}
                label={tl("copyLink")}
                variant="default"
                size="lg"
                className="h-11 flex-1 sm:h-10 sm:flex-none"
              />
              {canShare ? (
                <Button
                  type="button"
                  variant="outline"
                  size="icon-lg"
                  className="size-11 sm:hidden"
                  aria-label={tl("share")}
                  onClick={() => {
                    navigator.share({ url: mainCode.shareLink }).catch(() => undefined);
                  }}
                >
                  <Share2 aria-hidden />
                </Button>
              ) : null}
              <Button
                type="button"
                variant="outline"
                size="icon-lg"
                className="size-11 sm:hidden"
                aria-label={t("qr")}
                onClick={() => setQrOpen(true)}
              >
                <QrCode aria-hidden />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="lg"
                className="hidden sm:inline-flex"
                onClick={() => setQrOpen(true)}
              >
                <QrCode aria-hidden />
                {t("qr")}
              </Button>
            </div>
          </div>
        </div>
      </div>
      <p className="mt-5 flex items-start gap-2 text-xs leading-[18px] text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        {t("disclosureReminder")}
      </p>
      <QrDialog link={mainCode.shareLink} code={mainCode.code} open={qrOpen} onOpenChange={setQrOpen} />
    </AffiliateCard>
  );
}

function SetupMark({ state }: { state: SetupItem["state"] }) {
  if (state === "done") {
    return (
      <span className="flex size-[22px] shrink-0 items-center justify-center rounded-full bg-green-700 text-white">
        <Check className="size-3.5" aria-hidden />
      </span>
    );
  }
  if (state === "waiting") {
    return (
      <span className="flex size-[22px] shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300">
        <Clock className="size-3.5" aria-hidden />
      </span>
    );
  }
  if (state === "rejected") {
    return (
      <span className="flex size-[22px] shrink-0 items-center justify-center rounded-full bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300">
        <AlertCircle className="size-3.5" aria-hidden />
      </span>
    );
  }
  return <span className="size-[22px] shrink-0 rounded-full border-2 border-muted-foreground/40" aria-hidden />;
}

/**
 * What stands between this affiliate and a payout, while anything does. Gone
 * once everything is in place — a finished checklist is only noise.
 */
function SetupCard({
  data,
  setup,
  onOpenPayouts,
}: {
  data: AffiliateWorkspaceData;
  setup: AffiliateSetup;
  onOpenPayouts: () => void;
}) {
  const t = useTranslations("affiliate.account.workspace.setup");
  const methodLabel = usePayoutMethodLabel();

  const copy = (item: SetupItem): { title: string; hint?: string; action?: string } => {
    if (item.key === "method") {
      if (item.state === "done") {
        const detail = [data.payout.method ? methodLabel(data.payout.method) : null, data.payout.currency]
          .filter(Boolean)
          .join(" · ");
        return { title: t("method.done"), hint: detail || undefined };
      }
      if (item.state === "waiting") {
        return { title: t("method.waiting"), hint: t("method.waitingHint"), action: t("actions.view") };
      }
      return { title: t("method.todo"), hint: t("method.todoHint"), action: t("actions.add") };
    }
    if (item.state === "done") return { title: t("tax.done") };
    if (item.state === "waiting") {
      return { title: t("tax.waiting"), hint: t("tax.waitingHint"), action: t("actions.view") };
    }
    if (item.state === "rejected") {
      return {
        title: t("tax.rejected"),
        hint: data.tax.note || t("tax.rejectedHint"),
        action: t("actions.update"),
      };
    }
    return { title: t("tax.todo"), hint: t("tax.todoHint"), action: t("actions.submit") };
  };

  return (
    <AffiliateCard
      title={t("title")}
      description={setup.total > 1 ? t("descriptionTwo") : t("descriptionOne")}
      action={<AffiliateChip>{t("progress", { done: setup.done, total: setup.total })}</AffiliateChip>}
    >
      <ul className="-my-1.5">
        {setup.items.map((item, index) => {
          const { title, hint, action } = copy(item);
          return (
            <li
              key={item.key}
              className={cn("flex items-center gap-3.5 py-3.5", index > 0 && "border-t")}
            >
              <SetupMark state={item.state} />
              <div className="min-w-0 flex-1">
                <p className="text-sm leading-5 font-medium">{title}</p>
                {hint ? <p className="text-[13px] leading-5 text-muted-foreground">{hint}</p> : null}
              </div>
              {action ? (
                <Button type="button" variant="outline" className="h-11 shrink-0 sm:h-9" onClick={onOpenPayouts}>
                  {action}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </AffiliateCard>
  );
}

function RecentCommissions({ rows }: { rows: CommissionRow[] }) {
  const t = useTranslations("account.affiliate.dashboard");
  const tw = useTranslations("affiliate.account.workspace.commissions");
  const locale = useLocale();
  const [expanded, setExpanded] = useState(false);

  if (rows.length === 0) {
    return (
      <AffiliateCard title={t("recentCommissions")}>
        <p className="text-sm leading-5 font-medium">{t("noCommissions")}</p>
        <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">{tw("emptyHint")}</p>
      </AffiliateCard>
    );
  }

  const visible = expanded ? rows : rows.slice(0, COMMISSIONS_SHOWN);
  const thisYear = new Date().getFullYear();
  const day = (value: string) => {
    const date = new Date(value);
    return date.toLocaleDateString(locale, {
      month: "short",
      day: "numeric",
      ...(date.getFullYear() === thisYear ? {} : { year: "numeric" }),
    });
  };

  return (
    <AffiliateCard title={t("recentCommissions")} flush>
      <ul>
        {visible.map((row, index) => {
          const dimmed = row.status === "reversed" || row.status === "rejected";
          let note = day(row.date);
          if (row.status === "pending") {
            note += ` · ${row.holdUntil ? t("expectedApproval", { date: day(row.holdUntil) }) : tw("waiting")}`;
          }
          return (
            <li
              key={`${row.orderLast4}-${row.date}-${index}`}
              className="flex items-center gap-3 border-t px-5 py-3.5 sm:gap-4 sm:px-6"
            >
              <div className="min-w-0 flex-1">
                <p className={cn("truncate text-sm leading-5 font-medium", dimmed && "text-muted-foreground")}>
                  {t("orderEnding", { last4: row.orderLast4 })}
                </p>
                <p className="text-[13px] leading-5 text-muted-foreground">{note}</p>
              </div>
              <div className="flex flex-col items-end gap-1.5 sm:flex-row-reverse sm:items-center sm:gap-4">
                <span
                  className={cn(
                    "text-[15px] leading-5 font-semibold tabular-nums sm:w-20 sm:text-end",
                    dimmed && "text-muted-foreground line-through",
                  )}
                >
                  {formatCurrency(row.amount, row.currency || "USD", locale)}
                </span>
                <AffiliateChip tone={STATUS_TONE[row.status] ?? "pending"}>
                  {t(`status.${row.status}`)}
                </AffiliateChip>
              </div>
            </li>
          );
        })}
      </ul>
      {rows.length > COMMISSIONS_SHOWN ? (
        <div className="flex justify-center border-t px-4 py-2 sm:px-6">
          <Button
            type="button"
            variant="ghost"
            className="h-11 w-full sm:h-9 sm:w-auto"
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? tw("showLess") : tw("showAll", { count: rows.length })}
            <ChevronDown className={cn("transition-transform", expanded && "rotate-180")} aria-hidden />
          </Button>
        </div>
      ) : null}
    </AffiliateCard>
  );
}

function EarningRow({ icon: Icon, label, value, first }: { icon: LucideIcon; label: string; value: string; first?: boolean }) {
  return (
    <div className={cn("flex items-center gap-3 py-3", !first && "border-t")}>
      <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-primary/10 text-store-link">
        <Icon className="size-[18px]" aria-hidden />
      </span>
      <span className="flex-1 text-sm">{label}</span>
      <span className="text-lg font-bold tabular-nums sm:text-xl">{value}</span>
    </div>
  );
}

function Payline({ outlook, currency }: { outlook: PayoutOutlook; currency: string }) {
  const t = useTranslations("affiliate.account.workspace.earnings");
  const locale = useLocale();
  const methodLabel = usePayoutMethodLabel();
  const money = (amount: number) => formatCurrency(amount, currency, locale);
  const bold = (chunks: ReactNode) => <b className="font-semibold">{chunks}</b>;
  const box = "mt-1.5 rounded-xl bg-muted px-4 py-3.5 text-[13px] leading-5";

  if (outlook.kind === "below_minimum") {
    const percent = Math.min(100, Math.round((outlook.approved / outlook.minimum) * 100));
    return (
      <div className={box}>
        <div className="flex items-center justify-between gap-3">
          <span>{t.rich("nextPayout", { date: shortDate(outlook.date, locale), b: bold })}</span>
          <span className="tabular-nums">
            {t.rich("progress", { amount: money(outlook.approved), minimum: money(outlook.minimum), b: bold })}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label={t("progressLabel")}
          aria-valuemin={0}
          aria-valuemax={outlook.minimum}
          aria-valuenow={outlook.approved}
          className="mt-2 h-1.5 overflow-hidden rounded-full bg-foreground/10"
        >
          <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
        </div>
        <p className="mt-2 text-muted-foreground">{t("progressHint", { amount: money(outlook.remaining) })}</p>
      </div>
    );
  }

  let line: ReactNode;
  let Icon = CalendarDays;
  if (outlook.kind === "in_progress") {
    Icon = Clock;
    line = t("inProgress", { amount: formatCurrency(outlook.amount, outlook.currency, locale) });
  } else if (outlook.kind === "scheduled") {
    line = t.rich("nextPayoutTo", {
      date: shortDate(outlook.date, locale),
      method: methodLabel(outlook.method),
      b: bold,
    });
  } else if (outlook.minimum > 0) {
    line = t.rich("nextPayoutMinimum", {
      date: shortDate(outlook.date, locale),
      // A policy figure, as the header line says it: $25, not $25.00.
      amount: formatPolicyAmount(outlook.minimum, currency, locale),
      b: bold,
    });
  } else {
    line = t.rich("nextPayout", { date: shortDate(outlook.date, locale), b: bold });
  }

  return (
    <div className={cn(box, "flex items-start gap-2.5")}>
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{line}</span>
    </div>
  );
}

function EarningsCard({
  data,
  setup,
  dashboard,
  payouts,
}: {
  data: AffiliateWorkspaceData;
  setup: AffiliateSetup;
  dashboard: DashboardData;
  payouts: PayoutRow[];
}) {
  const t = useTranslations("account.affiliate.dashboard");
  const te = useTranslations("affiliate.account.workspace.earnings");
  const locale = useLocale();
  const money = (amount: number) => formatCurrency(amount, dashboard.currency || "USD", locale);

  const open = payouts.find((row) => row.status === "draft" || row.status === "processing");
  const outlook = payoutOutlook({
    approved: dashboard.approved,
    minimum: data.settings.minPayoutByCurrency[dashboard.currency] ?? 0,
    setupComplete: setup.complete,
    payoutMethod: data.payout.method,
    payoutDayOfMonth: data.settings.payoutDayOfMonth,
    openPayout: open ? { amount: open.amount + (open.bonusAmount ?? 0), currency: open.currency } : null,
  });

  return (
    <AffiliateCard title={te("title")}>
      <div className="-mt-2">
        <EarningRow icon={Clock} label={t("pending")} value={money(dashboard.pending)} first />
        <EarningRow icon={CheckCircle2} label={t("approved")} value={money(dashboard.approved)} />
        <EarningRow icon={Banknote} label={t("paid")} value={money(dashboard.paid)} />
      </div>
      <Payline outlook={outlook} currency={dashboard.currency || "USD"} />
    </AffiliateCard>
  );
}

function PerformanceNumbers({ window: windowValue, stale }: { window: DashboardWindow; stale: boolean }) {
  const t = useTranslations("account.affiliate.dashboard");
  const locale = useLocale();
  const { data } = useSuspenseResource<DashboardData>(`/api/affiliate/dashboard?window=${windowValue}`);

  const figures = [
    { key: "clicks", label: t("clicks"), value: (data?.clicks ?? 0).toLocaleString(locale) },
    { key: "orders", label: t("orders"), value: (data?.orders ?? 0).toLocaleString(locale) },
    {
      key: "conversion",
      label: t("conversion"),
      value: `${((data?.conversionRate ?? 0) * 100).toLocaleString(locale, { maximumFractionDigits: 1 })}%`,
    },
  ];

  return (
    <dl className={cn("grid grid-cols-3 gap-2 transition-opacity sm:gap-3", stale && "opacity-50")}>
      {figures.map((figure) => (
        <div key={figure.key} className="min-w-0">
          <dt className="text-xs leading-[18px] text-muted-foreground">{figure.label}</dt>
          <dd className="mt-0.5 text-xl leading-7 font-bold tabular-nums sm:text-[22px] sm:leading-[30px]">
            {figure.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The only place the time range applies. Switching keeps the figures on screen
 * (dimmed) until the new range arrives, instead of blanking them.
 */
function PerformanceCard() {
  const t = useTranslations("account.affiliate.dashboard");
  const tw = useTranslations("affiliate.account.workspace.performance");
  const [selected, setSelected] = useState<DashboardWindow>("30d");
  const shown = useDeferredValue(selected);

  return (
    <AffiliateCard>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base leading-6 font-semibold">{tw("title")}</h2>
        <SegmentedControl
          value={selected}
          onChange={setSelected}
          label={t("windowLabel")}
          options={(["30d", "90d", "all"] as const).map((value) => ({ value, label: t(`window.${value}`) }))}
          fullWidthOnMobile
        />
      </div>
      <div className="mt-4">
        <Suspense fallback={<Skeleton className="h-[52px] w-full" />}>
          <PerformanceNumbers window={shown} stale={shown !== selected} />
        </Suspense>
      </div>
    </AffiliateCard>
  );
}

function OverviewBodySkeleton() {
  return (
    <div className="grid items-start gap-5 sm:gap-6 lg:grid-cols-12" aria-busy="true">
      <Skeleton className="h-72 w-full rounded-xl lg:col-span-7" />
      <div className="space-y-5 sm:space-y-6 lg:col-span-5">
        <Skeleton className="h-64 w-full rounded-xl" />
        <Skeleton className="h-32 w-full rounded-xl" />
      </div>
    </div>
  );
}

function OverviewBody({ data, setup }: { data: AffiliateWorkspaceData; setup: AffiliateSetup }) {
  const t = useTranslations("affiliate.account.workspace.overview");
  // Both start now, so the payout list is not waiting on the dashboard.
  const dashboardResource = useResource<DashboardData>(DASHBOARD_URL);
  const payoutsResource = useResource<{ data: PayoutRow[] }>("/api/affiliate/payouts");
  const dashboardState = use(dashboardResource.promise);
  const payoutsState = use(payoutsResource.promise);

  const dashboard = dashboardState.data;
  if (!dashboard || !dashboard.hasAffiliate) {
    return (
      <AffiliateCard>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">{t("loadFailed")}</p>
          <Button type="button" variant="outline" onClick={() => void dashboardResource.refresh()}>
            {t("retry")}
          </Button>
        </div>
      </AffiliateCard>
    );
  }

  const payouts = payoutsState.data?.data ?? [];
  const minimum = data.settings.minPayoutByCurrency[dashboard.currency] ?? 0;

  return (
    <div className="grid items-start gap-5 sm:gap-6 lg:grid-cols-12">
      {/* On a phone the money comes first and the list after it; on a desktop they sit side by side. */}
      <div className="order-2 space-y-5 sm:space-y-6 lg:order-none lg:col-span-7">
        <RecentCommissions rows={dashboard.commissions} />
        {dashboard.commissions.length === 0 ? (
          <AffiliateHowItWorksCard
            payoutDay={data.settings.payoutDayOfMonth}
            minimum={minimum}
            currency={dashboard.currency || "USD"}
          />
        ) : null}
      </div>
      <div className="order-1 space-y-5 sm:space-y-6 lg:order-none lg:col-span-5">
        <EarningsCard data={data} setup={setup} dashboard={dashboard} payouts={payouts} />
        <PerformanceCard />
      </div>
    </div>
  );
}

export function AffiliateOverview({
  data,
  setup,
  onOpenPayouts,
}: {
  data: AffiliateWorkspaceData;
  setup: AffiliateSetup;
  onOpenPayouts: () => void;
}) {
  return (
    <div className="space-y-5 sm:space-y-6">
      {data.mainCode ? <LinkHero mainCode={data.mainCode} /> : null}
      {!setup.complete ? <SetupCard data={data} setup={setup} onOpenPayouts={onOpenPayouts} /> : null}
      <Suspense fallback={<OverviewBodySkeleton />}>
        <OverviewBody data={data} setup={setup} />
      </Suspense>
    </div>
  );
}
