"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ExternalLink } from "lucide-react";
import Link from "@/components/language/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { ImageUploadField } from "@/components/admin/settings/fields/image-upload-field";
import { SettingList, SettingRow } from "@/components/admin/settings/fields/setting-row";
import {
  AFFILIATE_SPOTLIGHT_LIMITS,
  type AffiliateLandingSettings,
} from "@/lib/affiliate/settings-defaults";

type AffiliateOption = { value: string; label: string; keywords?: string };

type ListPayload = {
  success?: boolean;
  data?: { data?: Array<{ _id?: string; name?: string; email?: string }> };
};
type DetailPayload = {
  success?: boolean;
  data?: { _id?: string; name?: string; email?: string; status?: string };
};

function toOption(row: { _id?: string; name?: string; email?: string }): AffiliateOption | null {
  if (!row._id) return null;
  const name = row.name?.trim() || row.email || row._id;
  return {
    value: row._id,
    label: row.email && row.email !== name ? `${name} · ${row.email}` : name,
    keywords: `${row.name ?? ""} ${row.email ?? ""}`,
  };
}

/**
 * Settings → Affiliate → Landing page: the two pictures of `/affiliate` and
 * its top-affiliate spotlight. The page's copy is fixed, translated text, so
 * only these are the merchant's to set.
 */
export function AffiliateLandingCard(props: {
  landing: AffiliateLandingSettings;
  disabled: boolean;
  updateNestedField: (path: string, value: unknown) => void;
}) {
  const t = useTranslations("admin.settings.affiliate.landing");
  const { landing, disabled, updateNestedField } = props;
  const spotlight = landing.spotlight;
  const set = (key: string, value: unknown) => updateNestedField(`affiliate.landing.${key}`, value);

  const [options, setOptions] = useState<AffiliateOption[]>([]);
  const [selected, setSelected] = useState<AffiliateOption | null>(null);
  const requestId = useRef(0);

  const search = useCallback(async (query: string) => {
    const id = ++requestId.current;
    const params = new URLSearchParams({ status: "approved", limit: "20" });
    if (query.trim()) params.set("search", query.trim());
    try {
      const res = await fetch(`/api/admin/affiliates?${params.toString()}`);
      const json = (await res.json()) as ListPayload;
      if (id !== requestId.current) return;
      const rows = json.data?.data ?? [];
      setOptions(rows.map(toOption).filter((row): row is AffiliateOption => row !== null));
    } catch {
      if (id === requestId.current) setOptions([]);
    }
  }, []);

  useEffect(() => {
    void search("");
  }, [search]);

  // The chosen affiliate may not be in the first page of results: read it
  // once so the field always names who is shown.
  useEffect(() => {
    const id = spotlight.affiliateId;
    if (!id) {
      setSelected(null);
      return;
    }
    if (selected?.value === id) return;
    let cancelled = false;
    fetch(`/api/admin/affiliates/${id}`)
      .then((res) => res.json() as Promise<DetailPayload>)
      .then((json) => {
        if (cancelled || !json.data) return;
        setSelected(toOption(json.data));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [spotlight.affiliateId, selected?.value]);

  const allOptions =
    selected && !options.some((option) => option.value === selected.value)
      ? [selected, ...options]
      : options;
  const spotlightDisabled = disabled || !spotlight.enabled;
  const quoteMissing = spotlight.enabled && (!spotlight.affiliateId || !spotlight.quote.trim());

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("heading")}</CardTitle>
        <CardDescription>
          {t("description")}{" "}
          <Link
            href="/affiliate"
            target="_blank"
            className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
          >
            {t("viewPage")}
            <ExternalLink className="size-3.5" aria-hidden />
          </Link>
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-8">
        <div className="grid gap-6 md:grid-cols-2">
          <div className="space-y-1.5">
            <ImageUploadField
              id="affiliateLandingHeroImage"
              label={t("heroImage.title")}
              value={landing.heroImage}
              disabled={disabled}
              previewAlt={t("heroImage.title")}
              previewClassName="object-cover"
              onChange={(value) => set("heroImage", value)}
            />
            <p className="text-xs text-muted-foreground">{t("heroImage.hint")}</p>
          </div>
          <div className="space-y-1.5">
            <ImageUploadField
              id="affiliateLandingVideoImage"
              label={t("videoImage.title")}
              value={landing.videoImage}
              disabled={disabled}
              previewAlt={t("videoImage.title")}
              previewClassName="object-cover"
              onChange={(value) => set("videoImage", value)}
            />
            <p className="text-xs text-muted-foreground">{t("videoImage.hint")}</p>
          </div>
        </div>

        <div className="space-y-4">
          <SettingList>
            <SettingRow label={t("spotlight.enabled.title")} hint={t("spotlight.enabled.hint")}>
              <Switch
                checked={spotlight.enabled}
                disabled={disabled}
                aria-label={t("spotlight.enabled.title")}
                onCheckedChange={(checked) => set("spotlight.enabled", checked)}
              />
            </SettingRow>
            <SettingRow label={t("spotlight.showStats.title")} hint={t("spotlight.showStats.hint")}>
              <Switch
                checked={spotlight.showStats}
                disabled={spotlightDisabled}
                aria-label={t("spotlight.showStats.title")}
                onCheckedChange={(checked) => set("spotlight.showStats", checked)}
              />
            </SettingRow>
          </SettingList>

          <div className="grid gap-4 md:grid-cols-3">
            <div className="min-w-0 space-y-2">
              <Label htmlFor="affiliateSpotlightAffiliate">{t("spotlight.affiliate.title")}</Label>
              <SearchableSelect
                id="affiliateSpotlightAffiliate"
                options={allOptions}
                value={spotlight.affiliateId}
                disabled={spotlightDisabled}
                placeholder={t("spotlight.affiliate.placeholder")}
                searchPlaceholder={t("spotlight.affiliate.search")}
                emptyText={t("spotlight.affiliate.empty")}
                onSearch={(query) => void search(query)}
                onValueChange={(value) => {
                  const option = allOptions.find((entry) => entry.value === value) ?? null;
                  setSelected(option);
                  set("spotlight.affiliateId", value);
                }}
              />
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="affiliateSpotlightName">{t("spotlight.name.title")}</Label>
              <Input
                id="affiliateSpotlightName"
                value={spotlight.name}
                maxLength={AFFILIATE_SPOTLIGHT_LIMITS.name}
                disabled={spotlightDisabled}
                placeholder={t("spotlight.name.placeholder")}
                onChange={(event) => set("spotlight.name", event.target.value)}
              />
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="affiliateSpotlightRole">{t("spotlight.role.title")}</Label>
              <Input
                id="affiliateSpotlightRole"
                value={spotlight.role}
                maxLength={AFFILIATE_SPOTLIGHT_LIMITS.role}
                disabled={spotlightDisabled}
                placeholder={t("spotlight.role.placeholder")}
                onChange={(event) => set("spotlight.role", event.target.value)}
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-4">
              <Label htmlFor="affiliateSpotlightQuote">{t("spotlight.quote.title")}</Label>
              <span className="text-xs tabular-nums text-muted-foreground">
                {spotlight.quote.length}/{AFFILIATE_SPOTLIGHT_LIMITS.quote}
              </span>
            </div>
            <Textarea
              id="affiliateSpotlightQuote"
              rows={3}
              value={spotlight.quote}
              maxLength={AFFILIATE_SPOTLIGHT_LIMITS.quote}
              disabled={spotlightDisabled}
              placeholder={t("spotlight.quote.placeholder")}
              onChange={(event) => set("spotlight.quote", event.target.value)}
            />
            <p className={quoteMissing ? "text-xs text-amber-700 dark:text-amber-400" : "text-xs text-muted-foreground"}>
              {quoteMissing ? t("spotlight.incomplete") : t("spotlight.quote.hint")}
            </p>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
