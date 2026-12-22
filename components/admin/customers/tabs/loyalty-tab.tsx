"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { NumberInput } from "@/components/ui/number-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast-notification";
import type { LoyaltyTier } from "../customer-detail-types";

export interface LoyaltyBalances {
  available: number;
  pending: number;
  /** Points earned within the tier window: what decides the tier. */
  tierPoints: number;
  /** Every point ever earned, net of the ones taken back. */
  lifetime?: number;
  /** Points owed after a refund took back points already spent. */
  debt?: number;
  tier: LoyaltyTier;
}

/** The ladder the customer is on. */
interface TierInfo {
  next: { tier: LoyaltyTier; pointsNeeded: number } | null;
  windowMonths: number;
  /** Extra points the customer's tier earns on an order, in percent. */
  bonusPercent: number;
}

/** A lot of points that has an end date. */
interface EndingLot {
  id: string;
  source: string;
  points: number;
  remaining: number;
  grantedAt: string;
  expiresAt: string;
}

type HistoryRow = {
  id: string;
  kind:
    | "order_pending"
    | "order_release"
    | "order_reverse"
    | "referral"
    | "adjustment"
    | "opening"
    | "redemption"
    | "redemption_release"
    | "redemption_restore"
    | "expiry";
  points: number;
  state: "pending" | "available";
  countsTowardTier: boolean;
  note?: string;
  orderNumber?: string;
  createdAt: string;
};

interface LoyaltyTabProps {
  customerId: string;
  /** Told after an adjustment, so the page header's balance follows it. */
  onBalancesChange?: (balances: LoyaltyBalances) => void;
}

/**
 * A customer's loyalty points: what they hold, what is waiting to be released,
 * and the last things that moved them. The balance is never typed into the
 * customer's form — an admin changes it here, as a signed entry with a reason,
 * which lands on the ledger like every other movement.
 *
 * Its words are `admin.customerLoyalty.*`: the admin screens are translated into
 * English and Bengali.
 */
export function LoyaltyTab({ customerId, onBalancesChange }: LoyaltyTabProps) {
  const t = useTranslations("admin.customerLoyalty");
  const locale = useLocale();
  const [loading, setLoading] = useState(true);
  const [balances, setBalances] = useState<LoyaltyBalances | null>(null);
  const [tier, setTier] = useState<TierInfo | null>(null);
  const [lots, setLots] = useState<EndingLot[]>([]);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [canAdjust, setCanAdjust] = useState(false);
  const [open, setOpen] = useState(false);
  const [direction, setDirection] = useState<"add" | "remove">("add");
  const [points, setPoints] = useState<number | undefined>(undefined);
  const [reason, setReason] = useState("");
  const [countsTowardTier, setCountsTowardTier] = useState(false);
  const [requestId, setRequestId] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/admin/customers/${customerId}/loyalty`);
        const data = await res.json().catch(() => null);
        if (!cancelled && res.ok && data?.success) {
          setBalances(data.data?.balances ?? null);
          setTier(data.data?.tier ?? null);
          setLots(data.data?.lots || []);
          setHistory(data.data?.history || []);
          setCanAdjust(Boolean(data.data?.canAdjust));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [customerId]);

  const openDialog = () => {
    setDirection("add");
    setPoints(undefined);
    setReason("");
    setCountsTowardTier(false);
    setRequestId(
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    setOpen(true);
  };

  const adjust = async () => {
    if (!points || points <= 0) {
      toast.error(t("toast.enterPoints"));
      return;
    }
    if (reason.trim().length < 3) {
      toast.error(t("toast.enterReason"));
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/customers/${customerId}/loyalty`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          points: direction === "add" ? points : -points,
          reason: reason.trim(),
          countsTowardTier,
          requestId,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.message || data?.error || "");
      toast.success(t("toast.updated"));
      setBalances(data.data?.balances ?? null);
      setTier(data.data?.tier ?? null);
      setLots(data.data?.lots || []);
      setHistory(data.data?.history || []);
      if (data.data?.balances) onBalancesChange?.(data.data.balances);
      setOpen(false);
    } catch (error) {
      toast.error((error instanceof Error && error.message) || t("toast.failed"));
    } finally {
      setSaving(false);
    }
  };

  const date = (value: string) =>
    new Date(value).toLocaleDateString(locale, {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  const count = (value: number) => value.toLocaleString(locale);
  /** The message under `prefix` for a value, or the one for anything else. */
  const labelOf = (prefix: "tiers" | "lotSources" | "kinds", value: string, fallback: string) =>
    t.has(`${prefix}.${value}`) ? t(`${prefix}.${value}`) : t(`${prefix}.${fallback}`);
  const tierName = (value: string) => labelOf("tiers", value, "bronze");

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
        <CardTitle>{t("title")}</CardTitle>
        {canAdjust ? (
          <Button type="button" size="sm" variant="outline" onClick={openDialog}>
            <Plus className="mr-1.5 h-4 w-4" />
            {t("adjustPoints")}
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-6">
        {loading ? (
          <Skeleton className="h-20 w-full" />
        ) : !balances ? (
          <p className="text-sm text-muted-foreground">{t("loadFailed")}</p>
        ) : (
          <div className="grid grid-cols-2 gap-6 sm:grid-cols-4">
            <div>
              <p className="text-2xl font-semibold">{count(balances.available)}</p>
              <p className="text-sm text-muted-foreground">{t("available")}</p>
            </div>
            <div>
              <p className="text-2xl font-semibold">{count(balances.pending)}</p>
              <p className="text-sm text-muted-foreground">{t("waiting")}</p>
            </div>
            <div>
              <p className="text-2xl font-semibold">{count(balances.tierPoints)}</p>
              <p className="text-sm text-muted-foreground">
                {tier
                  ? t("earnedInWindow", { months: tier.windowMonths })
                  : t("countsTowardTierLabel")}
              </p>
            </div>
            <div>
              <p className="text-2xl font-semibold">{tierName(balances.tier)}</p>
              <p className="text-sm text-muted-foreground">
                {tier?.next
                  ? t("tierMore", {
                      points: tier.next.pointsNeeded,
                      tier: tierName(tier.next.tier),
                    })
                  : tier
                    ? t("tierTop")
                    : t("tierFromPoints")}
                {tier && tier.bonusPercent > 0
                  ? ` · ${t("tierBonus", { percent: count(tier.bonusPercent) })}`
                  : ""}
              </p>
            </div>
          </div>
        )}

        {!loading && lots.length > 0 ? (
          <div className="space-y-2">
            <p className="text-sm font-medium">{t("expiringTitle")}</p>
            <div className="divide-y rounded-md border">
              {lots.map((lot) => (
                <div key={lot.id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                  <div className="min-w-0">
                    <p className="truncate">
                      {t("lotLeft", { remaining: count(lot.remaining), points: count(lot.points) })}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {t("lotGiven", {
                        source: labelOf("lotSources", lot.source, "other"),
                        date: date(lot.grantedAt),
                      })}
                    </p>
                  </div>
                  <span className="shrink-0 text-muted-foreground">
                    {t("lotExpires", { date: date(lot.expiresAt) })}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {!loading && balances && (balances.debt ?? 0) > 0 ? (
          <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
            {t("owes", { points: balances.debt ?? 0 })}
          </p>
        ) : null}

        {!loading && history.length > 0 ? (
          <div className="divide-y rounded-md border">
            {history.map((row) => (
              <div
                key={row.id}
                className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm"
              >
                <div className="min-w-0">
                  <p className="truncate">{labelOf("kinds", row.kind, "other")}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {date(row.createdAt)}
                    {row.orderNumber ? ` · ${t("orderRef", { number: row.orderNumber })}` : ""}
                    {row.note ? ` · ${row.note}` : ""}
                  </p>
                </div>
                <span
                  className={`shrink-0 font-medium ${
                    row.state === "pending"
                      ? "text-muted-foreground"
                      : row.points >= 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-destructive"
                  }`}
                >
                  {row.points >= 0 ? "+" : "−"}
                  {count(Math.abs(row.points))}
                </span>
              </div>
            ))}
          </div>
        ) : null}
      </CardContent>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="grid-cols-1">
          <DialogHeader>
            <DialogTitle>{t("dialog.title")}</DialogTitle>
            <DialogDescription>{t("dialog.description")}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="loyalty-direction">{t("dialog.change")}</Label>
                <Select
                  value={direction}
                  onValueChange={(value) => setDirection(value as "add" | "remove")}
                >
                  <SelectTrigger id="loyalty-direction">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="add">{t("dialog.give")}</SelectItem>
                    <SelectItem value="remove">{t("dialog.take")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="loyalty-points">{t("dialog.points")}</Label>
                <NumberInput
                  id="loyalty-points"
                  min={1}
                  step={1}
                  value={points}
                  normalize={Math.trunc}
                  onValueChange={setPoints}
                />
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="loyalty-reason">{t("dialog.reason")}</Label>
              <Textarea
                id="loyalty-reason"
                value={reason}
                maxLength={500}
                onChange={(event) => setReason(event.target.value)}
                placeholder={t("dialog.reasonPlaceholder")}
              />
            </div>
            <div className="flex items-start gap-2">
              <Checkbox
                id="loyalty-counts-toward-tier"
                className="mt-0.5"
                checked={countsTowardTier}
                onCheckedChange={(checked) => setCountsTowardTier(checked === true)}
              />
              <div className="grid gap-0.5">
                <Label htmlFor="loyalty-counts-toward-tier" className="font-normal leading-snug">
                  {t("dialog.countsTowardTier")}
                </Label>
                <p className="text-xs text-muted-foreground">{t("dialog.countsTowardTierHint")}</p>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>
              {t("dialog.cancel")}
            </Button>
            <Button onClick={() => void adjust()} disabled={saving}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {t("dialog.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
