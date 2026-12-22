"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NumberField, SwitchField, type RiderPaySectionProps } from "./rider-pay-fields";

const DEFAULTS = { enabled: false, presets: [] as number[], maximum: 0 };

/** "1, 2, 5" to [1, 2, 5]: positive numbers only, in the order written. */
export function parsePresets(text: string): number[] {
  return text
    .split(/[\s,;]+/)
    .map(Number)
    .filter((value) => Number.isFinite(value) && value > 0);
}

/** Whether shoppers can tip the rider at checkout, the amounts offered and the most one tip may be. */
export function RiderPayTipsSection({ settings, updateField }: RiderPaySectionProps) {
  const t = useTranslations("admin.settings.riderPay.tips");
  // `tips` is on the model but not yet on the admin Settings type.
  const saved = (settings.riderPay as { tips?: Partial<typeof DEFAULTS> } | undefined)?.tips;
  const tips = { ...DEFAULTS, ...saved };
  const currency = settings.general?.defaultCurrency || "USD";
  const set = (change: Partial<typeof DEFAULTS>) => updateField("riderPay.tips", { ...tips, ...change });
  const [text, setText] = useState(tips.presets.join(", "));

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <SwitchField
          id="tips-enabled"
          label={t("enable")}
          hint={t("enableHint")}
          checked={tips.enabled}
          onChange={(next) => set({ enabled: next })}
        />
        {tips.enabled ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="tips-presets">{t("amounts")}</Label>
              <Input
                id="tips-presets"
                className="w-48"
                inputMode="decimal"
                placeholder="1, 2, 5"
                value={text}
                onChange={(event) => setText(event.target.value)}
                onBlur={() => {
                  const presets = parsePresets(text);
                  setText(presets.join(", "));
                  set({ presets });
                }}
              />
              <p className="text-muted-foreground text-xs">
                {t("amountsHint", { currency })}
              </p>
            </div>
            <NumberField
              id="tips-maximum"
              label={t("largest")}
              hint={t("largestHint")}
              unit={currency}
              value={tips.maximum}
              onChange={(next) => set({ maximum: next ?? 0 })}
            />
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
