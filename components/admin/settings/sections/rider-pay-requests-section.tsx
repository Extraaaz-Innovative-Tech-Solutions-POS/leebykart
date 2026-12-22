"use client";

import { useTranslations } from "next-intl";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { NumberField, SwitchField, type RiderPaySectionProps } from "./rider-pay-fields";

const DEFAULTS = { enabled: false, minimum: 0, maxPerWeek: 0 };

/** Whether riders may ask for a payout from the app, the minimum and how many a week. */
export function RiderPayRequestsSection({ settings, updateField }: RiderPaySectionProps) {
  const t = useTranslations("admin.settings.riderPay.requests");
  const requests = { ...DEFAULTS, ...settings.riderPay?.payoutRequests };
  const currency = settings.general?.defaultCurrency || "USD";
  const set = (change: Partial<typeof DEFAULTS>) => updateField("riderPay.payoutRequests", { ...requests, ...change });

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <SwitchField
          id="payout-requests-enabled"
          label={t("enable")}
          hint={t("enableHint")}
          checked={requests.enabled}
          onChange={(next) => set({ enabled: next })}
        />
        {requests.enabled ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <NumberField
              id="payout-requests-minimum"
              label={t("minimum")}
              hint={t("minimumHint")}
              unit={currency}
              value={requests.minimum}
              onChange={(next) => set({ minimum: next ?? 0 })}
            />
            <NumberField
              id="payout-requests-max"
              label={t("perWeek")}
              hint={t("perWeekHint")}
              unit={t("perWeekUnit")}
              max={100}
              value={requests.maxPerWeek}
              onChange={(next) => set({ maxPerWeek: Math.round(next ?? 0) })}
            />
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
