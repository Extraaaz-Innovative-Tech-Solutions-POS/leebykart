"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import {
  Plus,
  Trash2,
  Globe,
  Youtube,
  Facebook,
  Instagram,
  Music2,
  MoreHorizontal,
  Megaphone,
  Users,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Clock,
  Wallet,
  Link2,
  Mail,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { NativeSelect } from "@/components/ui/native-select";
import { CountrySelect } from "@/components/common/country-multi-select";
import Link from "@/components/language/link";
import { toast } from "@/components/ui/toast-notification";
import { AffiliateStepper } from "@/components/account/affiliate/affiliate-stepper";
import { CHECKOUT_GATEWAY_LABELS, type CheckoutGatewayId } from "@/lib/payments/checkout-gateway-ids";
import { normalizeChannelUrl } from "@/lib/affiliate/channel-url";
import type { AffiliateApplicationSummary } from "@/components/account/affiliate/affiliate-status-card";

const CHANNEL_TYPES = ["website", "youtube", "facebook", "instagram", "tiktok", "other"] as const;
const AUDIENCE_RANGES = ["under_1k", "1k_10k", "10k_100k", "100k_1m", "over_1m"] as const;
const MAX_CHANNEL_ROWS = 5;
const PLAN_MAX_LENGTH = 1000;

const CHANNEL_ICONS: Record<(typeof CHANNEL_TYPES)[number], LucideIcon> = {
  website: Globe,
  youtube: Youtube,
  facebook: Facebook,
  instagram: Instagram,
  tiktok: Music2,
  other: MoreHorizontal,
};

type Channel = { type: (typeof CHANNEL_TYPES)[number]; url: string };

/** The real program facts the facts strip and benefits rail show — never invented copy. */
export interface AffiliateProgramFacts {
  platformRate: number;
  attributionWindowDays: number;
  payoutMethods: string[];
}

function SectionHeading({ icon: Icon, children }: { icon: LucideIcon; children: React.ReactNode }) {
  return (
    <div className="mb-1 flex items-center gap-2.5">
      <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-store-link">
        <Icon className="size-4" aria-hidden />
      </span>
      <h2 className="text-base font-semibold">{children}</h2>
    </div>
  );
}

/** "14h 32m" / "6m" — a plain duration, not full ICU pluralization; this only labels a secondary cooldown banner. */
function formatCooldown(ms: number): string {
  const totalMinutes = Math.max(1, Math.ceil(ms / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

export function AffiliateApplicationForm({
  onSubmitted,
  settings,
  mode = "apply",
  cooldownUntil,
  initial,
}: {
  onSubmitted: () => void;
  settings: AffiliateProgramFacts;
  /** "reapply" swaps the header copy for a rejected affiliate resubmitting. */
  mode?: "apply" | "reapply";
  /** The 24h re-application cooldown (lib/affiliate/applications.ts), ISO — disables submit until it passes. */
  cooldownUntil?: string | null;
  /**
   * The application being resubmitted: its answers start filled in, so a
   * rejected affiliate fixes what the note asked for instead of retyping it
   * all. The two promises are asked again.
   */
  initial?: AffiliateApplicationSummary;
}) {
  const t = useTranslations("affiliate.account.apply");
  const tStatus = useTranslations("affiliate.account.status");
  const tLanding = useTranslations("affiliate.landing");
  const [channels, setChannels] = useState<Channel[]>(() => {
    const previous = (initial?.channels ?? [])
      .slice(0, MAX_CHANNEL_ROWS)
      .map((row) => ({
        type: ((CHANNEL_TYPES as readonly string[]).includes(row.type) ? row.type : "other") as Channel["type"],
        url: row.url,
      }));
    return previous.length ? previous : [{ type: "website", url: "" }];
  });
  const [audienceRange, setAudienceRange] = useState<string>(
    initial?.audienceRange && (AUDIENCE_RANGES as readonly string[]).includes(initial.audienceRange)
      ? initial.audienceRange
      : "under_1k",
  );
  const [plan, setPlan] = useState(initial?.plan ?? "");
  const [country, setCountry] = useState(initial?.country ?? "");
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [disclosurePromise, setDisclosurePromise] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldownRemainingMs, setCooldownRemainingMs] = useState(0);

  // `Date.now()` only ever runs inside this effect/interval, never during
  // render, so the component stays pure while the banner still counts down.
  useEffect(() => {
    if (!cooldownUntil) {
      setCooldownRemainingMs(0);
      return;
    }
    const target = new Date(cooldownUntil).getTime();
    const tick = () => setCooldownRemainingMs(Math.max(0, target - Date.now()));
    tick();
    const id = setInterval(tick, 60_000);
    return () => clearInterval(id);
  }, [cooldownUntil]);

  const inCooldown = cooldownRemainingMs > 0;

  const updateChannel = (index: number, patch: Partial<Channel>) => {
    setChannels((rows) => rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };

  // A filled row must hold a link a reviewer can open; empty rows are dropped.
  const badChannel = (row: Channel) => row.url.trim().length > 0 && !normalizeChannelUrl(row.url);

  const canSubmit =
    !submitting &&
    !inCooldown &&
    channels.some((row) => row.url.trim().length > 0) &&
    !channels.some(badChannel) &&
    plan.trim().length > 0 &&
    country.length === 2 &&
    termsAccepted &&
    disclosurePromise;

  const submit = async () => {
    setError(null);
    const usableChannels = channels.filter((row) => row.url.trim().length > 0);
    if (usableChannels.length === 0) {
      setError(t("errors.channelRequired"));
      return;
    }
    setSubmitting(true);
    try {
      const response = await fetch("/api/affiliate/application", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channels: usableChannels,
          audienceRange,
          plan: plan.trim(),
          country,
          termsAccepted: true,
          disclosurePromise: true,
        }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.success) {
        throw new Error(json?.message || t("errors.submitFailed"));
      }
      toast.success(t("submitted"));
      onSubmitted();
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : t("errors.submitFailed");
      setError(message);
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  };

  const methodsText = settings.payoutMethods
    .map((method) =>
      tLanding.has(`methods.${method}`)
        ? tLanding(`methods.${method}`)
        : (CHECKOUT_GATEWAY_LABELS[method as CheckoutGatewayId] ?? method),
    )
    .join(", ");

  const rateText = tLanding("rateValue", { rate: settings.platformRate });
  const windowText = tLanding("windowValue", { days: settings.attributionWindowDays });

  const planChips = [
    t("planChipInstagram"),
    t("planChipYoutube"),
    t("planChipBlog"),
    t("planChipTiktok"),
  ];

  const addPlanChip = (text: string) => {
    setPlan((current) => {
      if (current.includes(text)) return current;
      const next = current.trim().length === 0 ? text : `${current.trim()} ${text}`;
      return next.slice(0, PLAN_MAX_LENGTH);
    });
  };

  const benefits: Array<{ key: string; icon: LucideIcon; title: string; description: string }> = [
    { key: "rate", icon: TrendingUp, title: rateText, description: t("benefitCommissionDesc") },
    { key: "window", icon: Clock, title: windowText, description: t("benefitWindowDesc") },
    { key: "payouts", icon: Wallet, title: methodsText || "—", description: t("benefitPayoutsDesc") },
    { key: "tools", icon: Link2, title: t("benefitToolsTitle"), description: t("benefitToolsDesc") },
  ];

  const nextSteps = [
    { key: "submit", label: t("nextStep1"), description: t("nextStep1Desc"), state: "done" as const },
    { key: "review", label: t("nextStep2"), description: t("nextStep2Desc"), state: "todo" as const, marker: 2 },
    { key: "earn", label: t("nextStep3"), description: t("nextStep3Desc"), state: "todo" as const, marker: 3 },
  ];

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-4">
        <div className="bg-card p-4">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {tLanding("rateLabel")}
          </p>
          <p className="mt-1 text-base font-semibold">{rateText}</p>
        </div>
        <div className="bg-card p-4">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {tLanding("windowLabel")}
          </p>
          <p className="mt-1 text-base font-semibold">{windowText}</p>
        </div>
        <div className="bg-card p-4">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {tLanding("methodsLabel")}
          </p>
          <p className="mt-1 text-sm leading-snug font-semibold sm:text-base">{methodsText || "—"}</p>
        </div>
        <div className="bg-card p-4">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {t("reviewLabel")}
          </p>
          <p className="mt-1 text-base font-semibold">{t("reviewValue")}</p>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
        <Card className="gap-0 overflow-hidden py-0">
          <div className="border-b p-6 sm:p-8">
            <h2 className="text-lg font-semibold">
              {mode === "reapply" ? tStatus("resubmitTitle") : t("title")}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">{t("description")}</p>
            {inCooldown ? (
              <p className="mt-3 flex items-center gap-2 rounded-md bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
                <Clock className="size-4 shrink-0" aria-hidden />
                {tStatus("cooldownBanner", { time: formatCooldown(cooldownRemainingMs) })}
              </p>
            ) : null}
          </div>

          <div className="border-b p-6 sm:p-8">
            <SectionHeading icon={Megaphone}>{t("channelsLabel")}</SectionHeading>
            <div className="mt-4 space-y-2.5">
              {channels.map((row, index) => {
                const Icon = CHANNEL_ICONS[row.type];
                return (
                  <div key={index} className="space-y-1">
                    <div className="flex items-center gap-2 rounded-lg border p-2">
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-store-link">
                        <Icon className="size-4" aria-hidden />
                      </span>
                      <NativeSelect
                        value={row.type}
                        onChange={(event) =>
                          updateChannel(index, { type: event.target.value as Channel["type"] })
                        }
                        className="w-36 shrink-0"
                      >
                        {CHANNEL_TYPES.map((type) => (
                          <option key={type} value={type}>
                            {t(`channelTypes.${type}`)}
                          </option>
                        ))}
                      </NativeSelect>
                      <Input
                        value={row.url}
                        onChange={(event) => updateChannel(index, { url: event.target.value })}
                        placeholder={t("channelUrlPlaceholder")}
                        className="min-w-0 flex-1"
                        aria-invalid={badChannel(row) || undefined}
                        aria-describedby={badChannel(row) ? `affiliate-channel-error-${index}` : undefined}
                      />
                      {channels.length > 1 ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="shrink-0"
                          onClick={() => setChannels((rows) => rows.filter((_, i) => i !== index))}
                          aria-label={t("removeChannel")}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      ) : null}
                    </div>
                    {badChannel(row) ? (
                      <p id={`affiliate-channel-error-${index}`} className="px-1 text-xs text-destructive">
                        {t("errors.channelUrl")}
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>
            {channels.length < MAX_CHANNEL_ROWS ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-3 border-dashed"
                onClick={() => setChannels((rows) => [...rows, { type: "other", url: "" }])}
              >
                <Plus className="mr-1.5 h-4 w-4" />
                {t("addChannel")}
              </Button>
            ) : null}
          </div>

          <div className="border-b p-6 sm:p-8">
            <SectionHeading icon={Users}>{t("audienceLabel")}</SectionHeading>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <label className="text-sm font-medium">{t("audienceLabel")}</label>
                <NativeSelect
                  value={audienceRange}
                  onChange={(event) => setAudienceRange(event.target.value)}
                >
                  {AUDIENCE_RANGES.map((range) => (
                    <option key={range} value={range}>
                      {t(`audienceRanges.${range}`)}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium">{t("countryLabel")}</label>
                <CountrySelect
                  value={country}
                  onChange={setCountry}
                  valueFormat="code"
                  restrictToAvailableCountries={false}
                />
              </div>
            </div>
          </div>

          <div className="border-b p-6 sm:p-8">
            <label className="text-sm font-medium">{t("planLabel")}</label>
            <Textarea
              value={plan}
              onChange={(event) => setPlan(event.target.value.slice(0, PLAN_MAX_LENGTH))}
              placeholder={t("planPlaceholder")}
              rows={4}
              className="mt-2"
            />
            <p className="text-right text-xs text-muted-foreground">
              {plan.length}/{PLAN_MAX_LENGTH}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {planChips.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => addPlanChip(chip)}
                  className="rounded-full border px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:border-primary hover:text-store-link"
                >
                  {chip}
                </button>
              ))}
            </div>
          </div>

          <div className="border-b p-6 sm:p-8">
            <SectionHeading icon={ShieldCheck}>{t("reviewLabel")}</SectionHeading>
            <div className="mt-4 space-y-3 rounded-lg bg-muted/40 p-4">
              <label className="flex items-start gap-2 text-sm">
                <Checkbox checked={termsAccepted} onCheckedChange={setTermsAccepted} />
                <span>
                  {t.rich("acceptTerms", {
                    link: (chunks) => (
                      <Link href="/affiliate-terms" className="underline underline-offset-4" target="_blank">
                        {chunks}
                      </Link>
                    ),
                  })}
                </span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <Checkbox checked={disclosurePromise} onCheckedChange={setDisclosurePromise} />
                <span>{t("acceptDisclosure")}</span>
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 bg-muted/30 p-6 sm:p-8">
            <Button disabled={!canSubmit} onClick={submit}>
              {submitting ? t("submitting") : t("submit")}
            </Button>
            {error ? <p className="text-sm text-destructive">{error}</p> : null}
          </div>
        </Card>

        <div className="space-y-4 lg:sticky lg:top-20">
          <Card className="p-5">
            <h3 className="mb-1 flex items-center gap-2 text-sm font-semibold">
              <Sparkles className="size-4 text-store-link" aria-hidden />
              {t("benefitsTitle")}
            </h3>
            <ul className="divide-y">
              {benefits.map((benefit) => (
                <li key={benefit.key} className="flex items-start gap-3 py-2.5 first:pt-1 last:pb-0">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-store-link">
                    <benefit.icon className="size-3.5" aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm leading-snug font-medium">{benefit.title}</p>
                    <p className="text-xs text-muted-foreground">{benefit.description}</p>
                  </div>
                </li>
              ))}
            </ul>
          </Card>

          <Card className="p-5">
            <h3 className="mb-3 text-sm font-semibold">{t("nextTitle")}</h3>
            <AffiliateStepper items={nextSteps} />
          </Card>

          <Card className="flex-row items-center gap-3 p-4">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
              <Mail className="size-4" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-medium">{t("helpTitle")}</p>
              <p className="text-xs text-muted-foreground">{t("helpDesc")}</p>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
