"use client";

import { useTranslations } from "next-intl";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { NumberInput } from "@/components/ui/number-input";
import { NumberField, SwitchField, type RiderPaySectionProps } from "./rider-pay-fields";

type Frequency = "off" | "weekly" | "biweekly" | "monthly";

/** The pay run's defaults (the model's: Monday and the 1st, midnight). */
const DEFAULTS = {
  frequency: "off" as Frequency,
  minimum: 0,
  weekday: 1,
  day: 1,
  cutOff: "00:00",
  autoApprove: false,
};

export function validCutOff(value: string) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/** How often riders are paid, the weekday or day, the cut-off time and whether payouts are approved automatically. */
export function RiderPayScheduleSection({ settings, updateField }: RiderPaySectionProps) {
  const t = useTranslations("admin.settings.riderPay.schedule");
  const weekdays = [
    t("weekdays.sunday"),
    t("weekdays.monday"),
    t("weekdays.tuesday"),
    t("weekdays.wednesday"),
    t("weekdays.thursday"),
    t("weekdays.friday"),
    t("weekdays.saturday"),
  ];
  const schedule = { ...DEFAULTS, ...settings.riderPay?.scheduledPayouts };
  const currency = settings.general?.defaultCurrency || "USD";
  const set = (change: Partial<typeof DEFAULTS>) => updateField("riderPay.scheduledPayouts", { ...schedule, ...change });

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="payout-frequency">{t("frequency")}</Label>
          <NativeSelect
            id="payout-frequency"
            className="w-64"
            value={schedule.frequency}
            onChange={(event) => set({ frequency: event.target.value as Frequency })}
          >
            <option value="off">{t("off")}</option>
            <option value="weekly">{t("weekly")}</option>
            <option value="biweekly">{t("biweekly")}</option>
            <option value="monthly">{t("monthly")}</option>
          </NativeSelect>
        </div>

        {schedule.frequency !== "off" ? (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              {schedule.frequency === "monthly" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="payout-day">{t("dayOfMonth")}</Label>
                  <NumberInput
                    id="payout-day"
                    min={1}
                    max={28}
                    step={1}
                    className="w-24"
                    value={schedule.day}
                    whenEmpty={1}
                    onValueChange={(next) => set({ day: Math.min(28, Math.max(1, Math.round(next ?? 1))) })}
                  />
                  <p className="text-muted-foreground text-xs">{t("dayOfMonthHint")}</p>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Label htmlFor="payout-weekday">{t("dayOfWeek")}</Label>
                  <NativeSelect
                    id="payout-weekday"
                    className="w-40"
                    value={schedule.weekday}
                    onChange={(event) => set({ weekday: Number(event.target.value) })}
                  >
                    {weekdays.map((name, index) => (
                      <option key={name} value={index}>
                        {name}
                      </option>
                    ))}
                  </NativeSelect>
                  {schedule.frequency === "biweekly" ? (
                    <p className="text-muted-foreground text-xs">{t("biweeklyHint")}</p>
                  ) : null}
                </div>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="payout-cutoff">{t("cutOff")}</Label>
                <Input
                  id="payout-cutoff"
                  type="time"
                  className="w-32"
                  value={schedule.cutOff}
                  aria-invalid={!validCutOff(schedule.cutOff) || undefined}
                  onChange={(event) => set({ cutOff: event.target.value })}
                />
                <p className="text-muted-foreground text-xs">
                  {t("cutOffHint")}
                </p>
              </div>
              <NumberField
                id="payout-schedule-minimum"
                label={t("minimum")}
                hint={t("minimumHint")}
                unit={currency}
                value={schedule.minimum}
                onChange={(next) => set({ minimum: next ?? 0 })}
              />
            </div>
            <SwitchField
              id="payout-auto-approve"
              label={t("autoApprove")}
              hint={t("autoApproveHint")}
              checked={schedule.autoApprove}
              onChange={(next) => set({ autoApprove: next })}
            />
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
