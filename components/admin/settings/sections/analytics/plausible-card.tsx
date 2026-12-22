"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import {
  Activity,
  CircleAlert,
  CircleCheck,
  Cloud,
  Info,
  Loader2,
  Server,
  TrendingUp,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { SecretInput } from "@/components/admin/settings/fields/secret-input";
import { credentialMeta } from "@/components/admin/settings/fields/use-credential-meta";
import { EnvSourceHint } from "@/components/admin/settings/fields/env-source-hint";
import { StatusBadge } from "@/components/admin/settings/fields/provider-card";
import type { Settings } from "@/components/admin/settings/types";
import type { PlausibleTestResult } from "@/components/admin/settings/use-admin-settings";
import {
  normalizePlausibleBaseUrl,
  normalizePlausibleDomain,
  plausibleScriptSrc,
} from "@/lib/analytics/plausible-config";
import { cn } from "@/lib/utils";
import {
  PlausibleSetupGuide,
  guideTags,
  type PlausibleHosting,
} from "./analytics-setup-guides";

const KEY_PATH = "analytics.plausibleApiKey";

/**
 * Plausible: where it runs, the site, the key, a test, and the guide for that
 * hosting. Self-hosted comes first and its server address gets its own tinted
 * box, because that address is also where every shopper's browser loads the
 * script from — the one value that silently counts no one when wrong.
 *
 * The status reads the SAVED copy: a domain alone already counts visits
 * ("Tracking only"); the API key only lets Storify read them back.
 */
export function PlausibleCard(props: {
  settings: Settings;
  savedSettings: Settings;
  isDirty: boolean;
  updateNestedField: (path: string, value: unknown) => void;
  onTest: () => Promise<PlausibleTestResult | undefined>;
}) {
  const t = useTranslations("admin.settings.analytics.plausible");
  const { settings, savedSettings, isDirty, updateNestedField } = props;
  const analytics = settings.analytics ?? {};
  const hosting: PlausibleHosting = analytics.plausibleSelfHosted ? "self" : "cloud";
  const envKey = Boolean(settings._meta?.envSources?.analytics?.plausibleApiKey);
  const keyMeta = credentialMeta(settings, KEY_PATH);

  const savedDomain = normalizePlausibleDomain(savedSettings.analytics?.plausibleDomain);
  const savedKey = credentialMeta(savedSettings, KEY_PATH).set || envKey;
  const status = !savedDomain ? "none" : savedKey ? "configured" : "trackingOnly";

  const [result, setResult] = useState<PlausibleTestResult | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  // A result describes the settings it tested; an edit makes it stale.
  const [wasDirty, setWasDirty] = useState(isDirty);
  if (wasDirty !== isDirty) {
    setWasDirty(isDirty);
    if (isDirty) setResult(null);
  }

  const server = analytics.plausibleBaseUrl ?? "";
  const scriptUrl = plausibleScriptSrc(
    normalizePlausibleBaseUrl(server) || "https://analytics.yourdomain.com",
  ).replace(/^https?:\/\//, "");
  const blocked = isDirty ? "dirty" : !savedDomain ? "setup" : null;

  const test = async () => {
    setIsTesting(true);
    setResult((await props.onTest()) ?? null);
    setIsTesting(false);
  };

  return (
    <Card>
      <CardHeader className="border-b">
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
            <TrendingUp aria-hidden className="size-5" />
          </span>
          <div className="min-w-0 space-y-1.5">
            <CardTitle>{t("title")}</CardTitle>
            <CardDescription>{t("description")}</CardDescription>
          </div>
        </div>
        <CardAction>
          {status === "trackingOnly" ? (
            <Badge variant="secondary">{t("trackingOnly")}</Badge>
          ) : (
            <StatusBadge configured={status === "configured"} />
          )}
        </CardAction>
      </CardHeader>

      <CardContent className="space-y-5">
        <fieldset className="space-y-2.5">
          <legend className="mb-2.5 text-sm font-medium">{t("hostingLabel")}</legend>
          <RadioGroup
            value={hosting}
            onValueChange={(value) =>
              updateNestedField("analytics.plausibleSelfHosted", value === "self")
            }
            className="grid gap-3 sm:grid-cols-2"
          >
            {(["self", "cloud"] as const).map((value) => (
              <label
                key={value}
                className="flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors hover:bg-muted/40 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5 has-[[data-state=checked]]:ring-1 has-[[data-state=checked]]:ring-primary"
              >
                <RadioGroupItem value={value} className="mt-0.5" />
                <span className="space-y-1">
                  <span className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                    {value === "self" ? (
                      <Server aria-hidden className="size-4 text-primary" />
                    ) : (
                      <Cloud aria-hidden className="size-4 text-muted-foreground" />
                    )}
                    {t(`${value}Title`)}
                    <Badge
                      variant="secondary"
                      className={cn(
                        "text-[11px]",
                        value === "self" &&
                          "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
                      )}
                    >
                      {value === "self" ? t("free") : t("paid")}
                    </Badge>
                  </span>
                  <span className="block text-xs leading-relaxed text-muted-foreground">
                    {t(`${value}Hint`)}
                  </span>
                </span>
              </label>
            ))}
          </RadioGroup>
        </fieldset>

        {hosting === "self" ? (
          <div className="space-y-2 rounded-xl border border-primary/25 bg-primary/5 p-4">
            <Label htmlFor="plausibleBaseUrl" className="flex items-center gap-2">
              <Server aria-hidden className="size-4 text-primary" />
              {t("serverLabel")}
            </Label>
            <Input
              id="plausibleBaseUrl"
              className="bg-background"
              value={server}
              onChange={(event) =>
                updateNestedField("analytics.plausibleBaseUrl", event.target.value)
              }
              onBlur={() => {
                const normalized = normalizePlausibleBaseUrl(server);
                if (normalized !== server) {
                  updateNestedField("analytics.plausibleBaseUrl", normalized);
                }
              }}
              placeholder="https://analytics.yourdomain.com"
              spellCheck={false}
              autoComplete="off"
            />
            {/^http:\/\//i.test(server.trim()) ? (
              <p className="text-xs text-amber-700 dark:text-amber-400">{t("serverHttp")}</p>
            ) : (
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t.rich("serverScript", { ...guideTags, url: scriptUrl })}
              </p>
            )}
          </div>
        ) : null}

        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="plausibleDomain">{t("domain")}</Label>
            <Input
              id="plausibleDomain"
              value={analytics.plausibleDomain ?? ""}
              onChange={(event) =>
                updateNestedField("analytics.plausibleDomain", event.target.value)
              }
              onBlur={() => {
                const typed = analytics.plausibleDomain ?? "";
                const normalized = normalizePlausibleDomain(typed);
                if (normalized !== typed) {
                  updateNestedField("analytics.plausibleDomain", normalized);
                }
              }}
              placeholder="yourdomain.com"
              spellCheck={false}
              autoComplete="off"
            />
            <p className="text-xs text-muted-foreground">{t("domainHint")}</p>
          </div>
          <div className="space-y-2">
            <SecretInput
              id="plausibleApiKey"
              label={t("apiKey")}
              value={analytics.plausibleApiKey ?? ""}
              onChange={(value) => updateNestedField(KEY_PATH, value)}
              onClear={() => updateNestedField(KEY_PATH, null)}
              secretSet={keyMeta.set}
              maskedHint={keyMeta.hint}
              placeholderWhenUnset={t("apiKeyPlaceholder")}
            />
            <p
              className={cn(
                "text-xs leading-relaxed",
                hosting === "cloud"
                  ? "text-amber-700 dark:text-amber-400"
                  : "text-muted-foreground",
              )}
            >
              {hosting === "cloud" ? t("apiKeyCloudHint") : t("apiKeySelfHint")}
            </p>
            <EnvSourceHint show={envKey} />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
          <TestOutcome blocked={blocked} result={result} />
          <Button
            type="button"
            variant="outline"
            disabled={Boolean(blocked) || isTesting}
            onClick={() => void test()}
          >
            {isTesting ? <Loader2 className="animate-spin" /> : <Activity />}
            {t("test.button")}
          </Button>
        </div>

        <PlausibleSetupGuide
          key={`${hosting}-${status}-${result?.ok === false}`}
          hosting={hosting}
          server={normalizePlausibleBaseUrl(server)}
          defaultOpen={
            result?.ok === false ? ["fix"] : status === "none" ? ["setup"] : []
          }
        />
      </CardContent>
    </Card>
  );
}

/** One line beside the Test button: why it waits, or what the last test found. */
function TestOutcome(props: {
  blocked: "dirty" | "setup" | null;
  result: PlausibleTestResult | null;
}) {
  const t = useTranslations("admin.settings.analytics.plausible.test");
  const { blocked, result } = props;

  if (blocked || !result) {
    return (
      <p
        className={cn(
          "flex min-w-0 flex-1 basis-64 items-start gap-2 text-sm",
          blocked === "dirty"
            ? "text-amber-700 dark:text-amber-400"
            : "text-muted-foreground",
        )}
      >
        <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
        {blocked === "dirty" ? t("saveFirst") : blocked === "setup" ? t("setupFirst") : t("idle")}
      </p>
    );
  }

  return (
    <p
      role={result.ok ? "status" : "alert"}
      className={cn(
        "flex min-w-0 flex-1 basis-64 items-start gap-2 text-sm",
        result.ok ? "text-emerald-700 dark:text-emerald-400" : "text-destructive",
      )}
    >
      {result.ok ? (
        <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0" />
      ) : (
        <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      )}
      <span>
        {result.ok
          ? result.mode === "stats"
            ? t("stats", { count: result.visitors })
            : t("script")
          : result.reason
            ? t(result.reason)
            : result.message || t("failed")}
      </span>
    </p>
  );
}
