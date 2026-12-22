"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { NumberInput } from "@/components/ui/number-input";
import { apiClient, ApiClientError } from "@/lib/api/client";
import type { AdminAffiliateListItem } from "@/lib/affiliate/affiliate-admin-list";

/**
 * Sets or clears one affiliate's `customRate`, overriding the platform and
 * category rates for every future commission row (P1-2 reads it). A separate
 * endpoint from `decide` — this is not an approve/reject/suspend/ban action.
 */
export function CustomRateDialog({
  affiliate,
  onOpenChange,
  onSaved,
}: {
  affiliate:
    | (Pick<AdminAffiliateListItem, "_id" | "name" | "email" | "customRate"> &
        Partial<Pick<AdminAffiliateListItem, "group">>)
    | null;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const t = useTranslations("admin.affiliatesPage.customRateDialog");
  const [useCustom, setUseCustom] = useState(false);
  const [rate, setRate] = useState<number | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!affiliate) return;
    setUseCustom(affiliate.customRate != null);
    setRate(affiliate.customRate ?? undefined);
    setError(null);
  }, [affiliate]);

  // An empty box is "not decided yet", never 0% — saving that would silently
  // stop every future commission. A typed 0 is still a deliberate 0%.
  const missingRate = useCustom && rate === undefined;

  const handleSave = async () => {
    if (!affiliate || missingRate) return;
    setSaving(true);
    setError(null);
    try {
      await apiClient.patch(`/api/admin/affiliates/${affiliate._id}/rate`, {
        customRate: useCustom ? rate : null,
      });
      onSaved();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : t("genericError"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={affiliate != null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {affiliate ? t("description", { name: affiliate.name || affiliate.email }) : null}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <label className="flex items-center justify-between gap-4">
            <span className="text-sm font-medium">{t("useCustomRate")}</span>
            <Switch checked={useCustom} onCheckedChange={setUseCustom} disabled={saving} />
          </label>
          {useCustom ? (
            <div className="flex items-center gap-2">
              <NumberInput
                min={0}
                max={50}
                step={0.5}
                className="h-9 w-24"
                value={rate}
                disabled={saving}
                aria-label={t("rateLabel")}
                onValueChange={setRate}
              />
              <span className="text-sm text-muted-foreground">%</span>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t("usesDefaultRate")}</p>
          )}
          {/* A custom rate replaces the whole rate table, the coupon-site factor included. */}
          {useCustom && affiliate?.group === "coupon_site" ? (
            <p className="rounded-lg border border-amber-300/60 bg-amber-50 px-3 py-2.5 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
              {t("couponSiteOverridden")}
            </p>
          ) : null}
          {error ? <p className="text-destructive text-sm">{error}</p> : null}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            {t("cancel")}
          </Button>
          <Button onClick={handleSave} disabled={saving || missingRate}>
            {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
