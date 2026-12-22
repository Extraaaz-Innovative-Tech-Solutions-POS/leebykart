"use client";

import { useTranslations } from "next-intl";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SwitchField, type RiderPaySectionProps } from "./rider-pay-fields";

/** Whether a cash handover starts with the rider's pay taken out of the cash. */
export function RiderPayNettingSection({ settings, updateField }: RiderPaySectionProps) {
  const t = useTranslations("admin.settings.riderPay.netting");
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <SwitchField
          id="netting-default"
          label={t("label")}
          hint={t("hint")}
          checked={settings.riderPay?.nettingDefault ?? false}
          onChange={(next) => updateField("riderPay.nettingDefault", next)}
        />
      </CardContent>
    </Card>
  );
}
