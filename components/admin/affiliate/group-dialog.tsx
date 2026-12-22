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
import { apiClient, ApiClientError } from "@/lib/api/client";
import type { AffiliateGroup } from "@/models/affiliate.model";

/**
 * Sets an affiliate's `group`: `standard`, or `coupon_site` — a
 * deal-aggregator site that republishes codes rather than referring its own
 * audience, which P1-2's rate resolution pays `platformRate *
 * couponSiteRateFactor` instead of the full rate (D2).
 */
export function GroupDialog({
  affiliate,
  onOpenChange,
  onSaved,
}: {
  affiliate: {
    _id: string;
    name: string;
    email: string;
    group: AffiliateGroup;
    customRate?: number | null;
  } | null;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const t = useTranslations("admin.affiliatesPage.groupDialog");
  const [couponSite, setCouponSite] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!affiliate) return;
    setCouponSite(affiliate.group === "coupon_site");
    setError(null);
  }, [affiliate]);

  const handleSave = async () => {
    if (!affiliate) return;
    setSaving(true);
    setError(null);
    try {
      await apiClient.patch(`/api/admin/affiliates/${affiliate._id}/group`, {
        group: couponSite ? "coupon_site" : "standard",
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
            <span className="text-sm font-medium">{t("couponSite")}</span>
            <Switch checked={couponSite} onCheckedChange={setCouponSite} disabled={saving} />
          </label>
          <p className="text-sm text-muted-foreground">
            {couponSite ? t("couponSiteHint") : t("standardHint")}
          </p>
          {/* A custom rate replaces the whole rate table, the coupon-site factor included. */}
          {couponSite && affiliate?.customRate != null ? (
            <p className="rounded-lg border border-amber-300/60 bg-amber-50 px-3 py-2.5 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
              {t("customRateOverrides", { rate: affiliate.customRate })}
            </p>
          ) : null}
          {error ? <p className="text-destructive text-sm">{error}</p> : null}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            {t("cancel")}
          </Button>
          <Button onClick={handleSave} disabled={saving}>
            {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
