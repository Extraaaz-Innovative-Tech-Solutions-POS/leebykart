"use client";

import { useTranslations } from "next-intl";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { NumberField, SwitchField, type RiderPaySectionProps } from "./rider-pay-fields";
import { SectionStub } from "./section-stub";

const DEFAULTS = { enabled: false, maximum: 0 };

/**
 * Settings → Store credit: let a rider add change from a cash delivery to the
 * customer's store wallet (delivery v2 plan §6.2 M2c). The customer confirms
 * with the delivery code they already give for a cash parcel; a guest has no
 * wallet, so a guest order never offers it.
 *
 * Shows its old stub until the tab hands it the settings and `updateField`.
 */
export function StoreCreditCashChangeSection(props: Partial<RiderPaySectionProps>) {
  const t = useTranslations("admin.settings.storeCredit.cashChange");
  const { settings, updateField } = props;
  if (!settings || !updateField) {
    return <SectionStub title={t("title")} description={t("stubDescription")} />;
  }

  const cashChange = { ...DEFAULTS, ...settings.storeCredit?.cashChange };
  const currency = settings.general?.defaultCurrency || "USD";
  const set = (change: Partial<typeof DEFAULTS>) => updateField("storeCredit.cashChange", { ...cashChange, ...change });

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <SwitchField
          id="cash-change-enabled"
          label={t("enable")}
          hint={t("enableHint")}
          checked={cashChange.enabled}
          onChange={(enabled) => set({ enabled })}
        />
        {cashChange.enabled ? (
          <NumberField
            id="cash-change-maximum"
            label={t("maximum")}
            hint={t("maximumHint")}
            unit={currency}
            value={cashChange.maximum}
            onChange={(next) => set({ maximum: next ?? 0 })}
          />
        ) : null}
      </CardContent>
    </Card>
  );
}
