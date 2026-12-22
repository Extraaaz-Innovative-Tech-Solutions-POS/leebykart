"use client";

import { useTranslations } from "next-intl";
import { Cookie } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { WarningBanner } from "@/components/ui/warning-banner";
import type { Settings } from "@/components/admin/settings/types";
import { guideTags } from "./analytics-setup-guides";

const MODES = ["regions", "everyone", "off"] as const;
const WAITS = ["analytics", "marketing", "never"] as const;

/**
 * Who sees the cookie banner, and what that holds back. Each choice says who
 * is asked in its own line, so nothing hides in a cut-off select. Two
 * exceptions get a box: "Regions" on a server no visitor country reaches
 * (it then asks everyone), and "Off".
 *
 * The "what waits" list is how the storefront gates them
 * (components/analytics/storefront-analytics.tsx): Google tags on analytics
 * consent, the ad pixels and the affiliate cookie on marketing consent, and
 * Plausible not at all — it sets no cookies.
 */
export function ConsentCard(props: {
  settings: Settings;
  updateNestedField: (path: string, value: unknown) => void;
}) {
  const t = useTranslations("admin.settings.analytics.consent");
  const { settings, updateNestedField } = props;
  const mode = settings.analytics?.cookieConsent ?? "regions";
  const regionsAskEveryone =
    mode === "regions" && settings._meta?.consentGeo?.country === null;

  return (
    <Card>
      <CardHeader className="border-b">
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/10 text-amber-700 dark:text-amber-400">
            <Cookie aria-hidden className="size-5" />
          </span>
          <div className="min-w-0 space-y-1.5">
            <CardTitle>{t("title")}</CardTitle>
            <CardDescription>{t("description")}</CardDescription>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <RadioGroup
          value={mode}
          onValueChange={(value) => updateNestedField("analytics.cookieConsent", value)}
          aria-label={t("label")}
          className="gap-0 divide-y overflow-hidden rounded-xl border"
        >
          {MODES.map((value) => (
            <label
              key={value}
              className="flex cursor-pointer items-start gap-3 px-4 py-3.5 transition-colors hover:bg-muted/40 has-[[data-state=checked]]:bg-primary/5"
            >
              <RadioGroupItem value={value} className="mt-0.5" />
              <span className="space-y-1">
                <span className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                  {t(value)}
                  {value === "regions" ? (
                    <Badge variant="secondary" className="bg-primary/10 text-[11px] text-primary">
                      {t("recommended")}
                    </Badge>
                  ) : null}
                </span>
                <span className="block text-xs leading-relaxed text-muted-foreground">
                  {t(`${value}Hint`)}
                </span>
              </span>
            </label>
          ))}
        </RadioGroup>

        {regionsAskEveryone ? (
          <WarningBanner title={t("noCountryTitle")}>
            {t.rich("noCountry", guideTags)}
          </WarningBanner>
        ) : null}
        {mode === "off" ? <WarningBanner>{t("offWarning")}</WarningBanner> : null}

        {mode !== "off" ? (
          <div className="space-y-2">
            <p className="text-sm font-medium">{t("waitsTitle")}</p>
            <dl className="divide-y rounded-xl border text-sm">
              {WAITS.map((wait) => (
                <div key={wait} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:gap-4">
                  <dt className="font-medium sm:w-44 sm:shrink-0">{t(`waits.${wait}`)}</dt>
                  <dd className="text-muted-foreground">{t(`waits.${wait}List`)}</dd>
                </div>
              ))}
            </dl>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
