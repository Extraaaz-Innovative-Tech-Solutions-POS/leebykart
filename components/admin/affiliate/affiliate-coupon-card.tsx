"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/hooks/use-locale-navigation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { apiClient, ApiClientError } from "@/lib/api/client";
import type { AdminAffiliateDetail } from "@/lib/affiliate/affiliate-admin-detail";

const LEAK_WARNING_RATIO = 0.5;

/**
 * The affiliate's personal coupon, as the admin sees it: create it on their
 * behalf, disable it (the admin's own action — see P4-1's spec), and the
 * 30-day leak signal (coupon orders with no click of this affiliate's
 * behind them — see lib/affiliate/coupon-leak.ts for what that proxy is).
 */
export function AffiliateCouponCard({
  affiliate,
  canManage,
}: {
  affiliate: AdminAffiliateDetail;
  canManage: boolean;
}) {
  const t = useTranslations("admin.affiliatesPage.couponCard");
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      await apiClient.post(`/api/admin/affiliates/${affiliate._id}/coupon`, {});
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : t("genericError"));
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    setBusy(true);
    setError(null);
    try {
      await apiClient.delete(`/api/admin/affiliates/${affiliate._id}/coupon`);
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : t("genericError"));
    } finally {
      setBusy(false);
    }
  };

  const leak = affiliate.couponLeak;
  const showLeakWarning = Boolean(leak && leak.ratio > LEAK_WARNING_RATIO);

  return (
    <div className="space-y-3 text-sm">
      {affiliate.coupon ? (
        <>
          <div className="flex items-center gap-2">
            <p className="font-mono text-base">{affiliate.coupon.code}</p>
            <Badge variant={affiliate.coupon.status === "active" ? "default" : "secondary"}>
              {affiliate.coupon.status === "active" ? t("active") : t("disabledStatus")}
            </Badge>
          </div>
          <p className="text-muted-foreground">{t("percentOff", { percent: affiliate.coupon.percent })}</p>
          {showLeakWarning ? (
            <p className="text-amber-700 dark:text-amber-400">
              {t("leakWarning", { percent: Math.round((leak?.ratio ?? 0) * 100) })}
            </p>
          ) : null}
          {canManage && affiliate.coupon.status === "active" ? (
            <Button variant="outline" size="sm" disabled={busy} onClick={disable}>
              {t("disable")}
            </Button>
          ) : null}
        </>
      ) : (
        <>
          <p className="text-muted-foreground">{t("none")}</p>
          {canManage ? (
            <Button variant="outline" size="sm" disabled={busy} onClick={create}>
              {t("create")}
            </Button>
          ) : null}
        </>
      )}
      {error ? <p className="text-destructive text-sm">{error}</p> : null}
    </div>
  );
}
