"use client";

import { useTranslations } from "next-intl";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { NumberInput } from "@/components/ui/number-input";
import { Switch } from "@/components/ui/switch";
import type { RiderPayPlanSettings } from "@/components/admin/settings/types";
import { SectionStub } from "./section-stub";

type RiderFee = NonNullable<RiderPayPlanSettings["riderFee"]>;

/**
 * A charge taken from the rider for each delivered job (PLAN §6.2 M2a, D8):
 * a fixed amount, or a share of the delivery fee the customer paid. It posts
 * as the wallet entry `commission` with the delivery's pay. Off by default.
 */
export function PlanRiderFeeEditor(props: {
  riderFee?: RiderPayPlanSettings["riderFee"];
  currency?: string;
  onChange?: (riderFee: RiderFee | null) => void;
}) {
  const t = useTranslations("admin.settings.riderPay.fee");
  const { riderFee, onChange } = props;
  if (!onChange) {
    return <SectionStub title={t("title")} description={t("stubDescription")} />;
  }
  const currency = props.currency || "";
  const percent = riderFee?.kind === "share_of_delivery_fee";

  return (
    <div className="space-y-3 rounded-lg border p-3">
      <label className="flex items-start justify-between gap-4">
        <span>
          <span className="block text-sm font-medium">{t("toggle")}</span>
          <span className="text-muted-foreground block text-xs">
            {t("toggleHint")}
          </span>
        </span>
        <Switch
          checked={Boolean(riderFee)}
          onCheckedChange={(on) => onChange(on ? { kind: "fixed", amount: 0 } : null)}
          aria-label={t("toggle")}
        />
      </label>
      {riderFee ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="rider-fee-kind">{t("kind")}</Label>
            <NativeSelect
              id="rider-fee-kind"
              className="w-full"
              value={riderFee.kind}
              onChange={(event) => onChange({ ...riderFee, kind: event.target.value as RiderFee["kind"] })}
            >
              <option value="fixed">{t("fixed")}</option>
              <option value="share_of_delivery_fee">{t("share")}</option>
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rider-fee-amount">{percent ? t("shareLabel") : t("amountLabel")}</Label>
            <div className="flex items-center gap-2">
              <NumberInput
                id="rider-fee-amount"
                min={0}
                max={percent ? 100 : undefined}
                step={0.01}
                className="w-32"
                value={riderFee.amount}
                whenEmpty={0}
                onValueChange={(amount) => onChange({ ...riderFee, amount: amount ?? 0 })}
              />
              <span className="text-muted-foreground text-sm">{percent ? "%" : currency}</span>
            </div>
            <p className="text-muted-foreground text-xs">
              {percent ? t("shareHint") : t("amountHint")}
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
