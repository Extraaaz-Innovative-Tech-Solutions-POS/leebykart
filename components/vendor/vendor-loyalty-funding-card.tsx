"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast-notification";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { useAppSettings } from "@/providers/app-settings-provider";

interface FundingState {
  /** Whether the store lets sellers fund points right now. */
  available: boolean;
  /** The share of the points paid of their goods a funding seller bears. */
  percent: number;
  /** Whether this seller has chosen to. */
  enabled: boolean;
}

const API = "/api/vendor/loyalty-funding";

/**
 * Whether this seller pays for the loyalty points shoppers spend on their goods
 * (lib/loyalty/vendor-funding.ts). Hidden until the store allows it, unless the
 * seller already opted in, so they can still switch it off; not at all while
 * the store has loyalty switched off, when no points are spent. Saves on its
 * own, at once: it is a choice about future orders, not a field of the payment
 * form.
 */
export function VendorLoyaltyFundingCard() {
  const t = useTranslations();
  const tr = useFallbackTranslator(t);
  const { loyaltyEnabled } = useAppSettings();
  const [state, setState] = useState<FundingState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!loyaltyEnabled) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(API, { cache: "no-store" });
        const json = (await response.json()) as { success?: boolean; data?: FundingState };
        if (!cancelled && response.ok && json.success && json.data) setState(json.data);
      } catch {
        // The card is an extra: a failed read leaves the rest of the page as it was.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loyaltyEnabled]);

  const choose = useCallback(
    async (enabled: boolean) => {
      setBusy(true);
      try {
        const response = await fetch(API, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled }),
        });
        const json = (await response.json()) as { success?: boolean; data?: FundingState; message?: string };
        if (!response.ok || !json.success || !json.data) {
          throw new Error(json.message || tr("vendor.loyaltyFunding.saveFailed", "Could not save that. Try again."));
        }
        setState(json.data);
        toast.success(tr("common.saved", "Saved"));
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : tr("vendor.loyaltyFunding.saveFailed", "Could not save that. Try again."),
        );
      } finally {
        setBusy(false);
      }
    },
    [tr],
  );

  if (!loyaltyEnabled || !state || (!state.available && !state.enabled)) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{tr("vendor.loyaltyFunding.title", "Customer loyalty points")}</CardTitle>
        <CardDescription>
          {tr(
            "vendor.loyaltyFunding.description",
            "Shoppers can pay for part of an order with the points they have earned. By default the store pays for them and you are paid in full.",
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <Label htmlFor="vendor-loyalty-funding">
              {tr("vendor.loyaltyFunding.switch", "Fund the points spent on my products")}
            </Label>
            <p className="text-sm text-muted-foreground">
              {tr(
                "vendor.loyaltyFunding.switchHint",
                "When a shopper pays for your goods with points, {percent}% of what the points paid comes out of your payout. Your commission stays on the full price. It applies to orders placed after you switch it on; if a refund gives the points back, so does your share.",
                { percent: state.percent },
              )}
            </p>
            {!state.available ? (
              <p className="text-sm text-amber-700 dark:text-amber-400">
                {tr(
                  "vendor.loyaltyFunding.notAllowed",
                  "The store is not letting sellers fund points right now, so this has no effect until it does.",
                )}
              </p>
            ) : null}
          </div>
          <Switch
            id="vendor-loyalty-funding"
            checked={state.enabled}
            disabled={busy}
            onCheckedChange={(checked) => void choose(checked)}
          />
        </div>
      </CardContent>
    </Card>
  );
}
