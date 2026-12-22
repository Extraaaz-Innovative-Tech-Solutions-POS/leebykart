"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Plus, X } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { NumberInput } from "@/components/ui/number-input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { toast } from "@/components/ui/toast-notification";
import { StickySaveFooter } from "@/components/admin/settings/sections/sticky-save-footer";

interface Override {
  productId?: string;
  collectionId?: string;
  rate: number;
  title?: string | null;
}

interface AffiliateResponse {
  affiliate: {
    enabled: boolean;
    extraRate: number;
    productOverrides: Override[];
    collectionOverrides: Override[];
    pendingChange?: { rate: number; effectiveAt: string } | null;
  };
  vendorExtra: { minRate: number; maxRate: number; decreaseNoticeDays: number };
}

const SEARCH_DEBOUNCE_MS = 250;

function useCatalogueSearch(endpoint: string) {
  const [options, setOptions] = useState<{ value: string; label: string }[]>([]);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const search = (query: string) => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      try {
        const response = await fetch(
          `${endpoint}${query ? `?search=${encodeURIComponent(query)}` : ""}`,
        );
        const json = await response.json().catch(() => null);
        setOptions(Array.isArray(json?.data) ? json.data : []);
      } catch {
        // A failed search just leaves the list as it was.
      }
    }, SEARCH_DEBOUNCE_MS);
  };

  useEffect(() => {
    search("");
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { options, search };
}

function OverrideList(props: {
  idKey: "productId" | "collectionId";
  overrides: Override[];
  endpoint: string;
  min: number;
  max: number;
  disabled: boolean;
  addLabel: string;
  pickerPlaceholder: string;
  searchPlaceholder: string;
  emptyText: string;
  rateLabel: string;
  removeLabel: string;
  onChange: (next: Override[]) => void;
}) {
  const { idKey, overrides, endpoint, min, max, disabled } = props;
  const { options, search } = useCatalogueSearch(endpoint);
  const [picked, setPicked] = useState("");

  const existingIds = new Set(overrides.map((o) => o[idKey]));
  const pickable = options.filter((o) => !existingIds.has(o.value));

  const add = () => {
    if (!picked) return;
    const label = options.find((o) => o.value === picked)?.label ?? null;
    props.onChange([...overrides, { [idKey]: picked, rate: min, title: label } as Override]);
    setPicked("");
  };

  return (
    <div className="space-y-3">
      {overrides.length > 0 ? (
        <ul className="space-y-2">
          {overrides.map((override, index) => (
            <li
              key={override[idKey]}
              className="flex items-center justify-between gap-3 rounded-lg border p-3"
            >
              <span className="min-w-0 flex-1 truncate text-sm font-medium">
                {override.title || override[idKey]}
              </span>
              <NumberInput
                min={min}
                max={max}
                step={0.5}
                className="h-9 w-24"
                value={override.rate}
                disabled={disabled}
                aria-label={props.rateLabel}
                onValueChange={(next) =>
                  props.onChange(
                    overrides.map((o, i) => (i === index ? { ...o, rate: next ?? min } : o)),
                  )
                }
              />
              <span className="text-sm text-muted-foreground">%</span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-9 w-9"
                disabled={disabled}
                aria-label={props.removeLabel}
                onClick={() => props.onChange(overrides.filter((_, i) => i !== index))}
              >
                <X className="h-4 w-4" />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex items-center gap-2">
        <div className="min-w-[220px] flex-1">
          <SearchableSelect
            options={pickable}
            value={picked}
            onValueChange={setPicked}
            onSearch={search}
            disabled={disabled}
            placeholder={props.pickerPlaceholder}
            searchPlaceholder={props.searchPlaceholder}
            emptyText={props.emptyText}
          />
        </div>
        <Button type="button" variant="outline" size="sm" disabled={disabled || !picked} onClick={add}>
          <Plus className="mr-1.5 h-4 w-4" />
          {props.addLabel}
        </Button>
      </div>
    </div>
  );
}

export function VendorAffiliateSettingsCard() {
  const t = useTranslations("vendor.affiliatesPage");
  const locale = useLocale();
  const [data, setData] = useState<AffiliateResponse | null>(null);
  const [draft, setDraft] = useState<AffiliateResponse["affiliate"] | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      const response = await fetch("/api/vendor/affiliates");
      const json = await response.json().catch(() => null);
      if (response.ok && json?.success) {
        setData(json.data);
        setDraft(json.data.affiliate);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  if (loading) {
    return (
      <Card>
        <CardContent className="p-6 sm:p-8">
          <div className="h-32 animate-pulse rounded-md bg-muted" />
        </CardContent>
      </Card>
    );
  }

  if (!data || !draft) return null;

  const { vendorExtra } = data;
  const isDirty = JSON.stringify(draft) !== JSON.stringify(data.affiliate);

  const save = async () => {
    setSaving(true);
    try {
      const response = await fetch("/api/vendor/affiliates", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled: draft.enabled,
          extraRate: draft.extraRate,
          productOverrides: draft.productOverrides.map((o) => ({
            productId: o.productId,
            rate: o.rate,
          })),
          collectionOverrides: draft.collectionOverrides.map((o) => ({
            collectionId: o.collectionId,
            rate: o.rate,
          })),
        }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.success) {
        throw new Error(json?.message || t("saveFailed"));
      }
      setData(json.data);
      setDraft(json.data.affiliate);
      toast.success(t("saved"));
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : t("saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  const pendingText = draft.pendingChange
    ? t("pendingChange", {
        rate: draft.pendingChange.rate,
        date: new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(
          new Date(draft.pendingChange.effectiveAt),
        ),
      })
    : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="flex items-center justify-between gap-4 rounded-lg border p-4">
          <div className="space-y-1">
            <h4 className="font-medium">{t("optIn.title")}</h4>
            <p className="text-sm text-muted-foreground">{t("optIn.description")}</p>
          </div>
          <Switch
            checked={draft.enabled}
            disabled={saving}
            aria-label={t("optIn.title")}
            onCheckedChange={(checked) => setDraft({ ...draft, enabled: checked })}
          />
        </div>

        {pendingText ? (
          <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
            {pendingText}
          </p>
        ) : null}

        <div className="flex items-center justify-between gap-4 rounded-lg border p-4">
          <div className="space-y-1">
            <h4 className="font-medium">{t("extraRate.title")}</h4>
            <p className="text-sm text-muted-foreground">
              {t("extraRate.hint", { min: vendorExtra.minRate, max: vendorExtra.maxRate })}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <NumberInput
              min={vendorExtra.minRate}
              max={vendorExtra.maxRate}
              step={0.5}
              className="h-9 w-24"
              value={draft.extraRate}
              disabled={saving || !draft.enabled}
              aria-label={t("extraRate.title")}
              onValueChange={(next) =>
                setDraft({ ...draft, extraRate: next ?? vendorExtra.minRate })
              }
            />
            <span className="text-sm text-muted-foreground">%</span>
          </div>
        </div>

        <div className="space-y-3 border-t pt-6">
          <div className="space-y-1">
            <h4 className="font-medium">{t("productOverrides.title")}</h4>
            <p className="text-sm text-muted-foreground">{t("productOverrides.hint")}</p>
          </div>
          <OverrideList
            idKey="productId"
            overrides={draft.productOverrides}
            endpoint="/api/vendor/affiliates/products"
            min={vendorExtra.minRate}
            max={vendorExtra.maxRate}
            disabled={saving}
            addLabel={t("productOverrides.add")}
            pickerPlaceholder={t("productOverrides.pickerPlaceholder")}
            searchPlaceholder={t("productOverrides.searchPlaceholder")}
            emptyText={t("productOverrides.empty")}
            rateLabel={t("productOverrides.rateLabel")}
            removeLabel={t("productOverrides.remove")}
            onChange={(next) => setDraft({ ...draft, productOverrides: next })}
          />
        </div>

        <div className="space-y-3 border-t pt-6">
          <div className="space-y-1">
            <h4 className="font-medium">{t("collectionOverrides.title")}</h4>
            <p className="text-sm text-muted-foreground">{t("collectionOverrides.hint")}</p>
          </div>
          <OverrideList
            idKey="collectionId"
            overrides={draft.collectionOverrides}
            endpoint="/api/vendor/affiliates/collections"
            min={vendorExtra.minRate}
            max={vendorExtra.maxRate}
            disabled={saving}
            addLabel={t("collectionOverrides.add")}
            pickerPlaceholder={t("collectionOverrides.pickerPlaceholder")}
            searchPlaceholder={t("collectionOverrides.searchPlaceholder")}
            emptyText={t("collectionOverrides.empty")}
            rateLabel={t("collectionOverrides.rateLabel")}
            removeLabel={t("collectionOverrides.remove")}
            onChange={(next) => setDraft({ ...draft, collectionOverrides: next })}
          />
        </div>

        <p className="text-xs text-muted-foreground">{t("explanation")}</p>
      </CardContent>

      <StickySaveFooter
        label={t("save")}
        isSaving={saving}
        isDirty={isDirty}
        disabled={saving || !isDirty}
        onSave={save}
        onDiscard={() => setDraft(data.affiliate)}
      />
    </Card>
  );
}
