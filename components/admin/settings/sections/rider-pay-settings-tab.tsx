"use client";

import { useLocale, useTranslations } from "next-intl";
import { Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { formatCurrency } from "@/lib/intl/money";
import { calculateRiderPay } from "@/lib/delivery/pay-engine";
import type { IRiderPayPlan } from "@/models/settings.model";
import type {
  RiderPayPlanSettings,
  Settings,
} from "@/components/admin/settings/types";
import { PlanGuaranteesEditor, guaranteeProblems } from "./plan-guarantees-editor";
import { PlanRiderFeeEditor } from "./plan-rider-fee-editor";
import { NumberField } from "./rider-pay-fields";
import { RiderPayNettingSection } from "./rider-pay-netting-section";
import { RiderPayTipsSection } from "./rider-pay-tips-section";
import { RiderPayRequestsSection } from "./rider-pay-requests-section";
import { RiderPayScheduleSection, validCutOff } from "./rider-pay-schedule-section";
import { RiderPayWalletSection } from "./rider-pay-wallet-section";
import { SettingsTabHeader } from "./settings-tab-header";
import { StickySaveFooter } from "./sticky-save-footer";

/** The server's own cap (section-registry.ts). */
const MAX_PLANS = 20;

/** The delivery the example line under each plan prices. */
const EXAMPLE = { distanceKm: 5, deliveryCharge: 100 };

function newId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * One default whenever there is a plan at all: a rider with no plan of their
 * own earns under it, so removing or un-defaulting it hands the flag to the
 * first plan rather than leaving none.
 */
function withOneDefault(plans: RiderPayPlanSettings[]): RiderPayPlanSettings[] {
  const index = Math.max(0, plans.findIndex((plan) => plan.isDefault));
  return plans.map((plan, i) => ({ ...plan, isDefault: i === index }));
}

export function riderPayProblems(plans: RiderPayPlanSettings[]) {
  return plans.map((plan) => ({
    noName: !plan.name.trim(),
    minAboveMax:
      typeof plan.minimum === "number" &&
      typeof plan.maximum === "number" &&
      plan.minimum > plan.maximum,
  }));
}

/**
 * Settings → Rider pay: the plans riders earn under (lib/delivery/pay-engine.ts).
 * Each rider is on one, chosen on their profile; one with none earns under the
 * default. A job records the version of its plan when its pay is worked out,
 * so an edit here changes future deliveries only — the server stamps a new
 * version only on a plan that actually changed.
 */
export function RiderPaySettingsTab(props: {
  settings: Settings;
  isSaving: boolean;
  isDirty: boolean;
  updateField: (path: string, value: unknown) => void;
  onSave: () => void | Promise<unknown>;
  onDiscard?: () => void;
}) {
  const t = useTranslations("admin.settings.riderPay");
  const tSettings = useTranslations("admin.settings");
  const locale = useLocale();
  const { settings, updateField } = props;
  const plans = settings.riderPay?.plans ?? [];
  const currency = settings.general?.defaultCurrency || "USD";
  const problems = riderPayProblems(plans);
  const cutOff = settings.riderPay?.scheduledPayouts?.cutOff;
  const blocked =
    problems.some((problem) => problem.noName || problem.minAboveMax) ||
    plans.some((plan) => guaranteeProblems(plan.guarantees).some((p) => p.noName || p.noDays || p.badTime)) ||
    (cutOff !== undefined && !validCutOff(cutOff));
  const money = (amount: number) => formatCurrency(amount, currency, locale);

  const setPlans = (next: RiderPayPlanSettings[]) =>
    updateField("riderPay.plans", next.length ? withOneDefault(next) : next);
  const patch = (index: number, change: Partial<RiderPayPlanSettings>) =>
    setPlans(plans.map((plan, i) => (i === index ? { ...plan, ...change } : plan)));

  const addPlan = () =>
    setPlans([
      ...plans,
      {
        id: newId(),
        name: plans.length ? "" : t("firstPlanName"),
        isDefault: plans.length === 0,
        fixed: 0,
        commissionPercent: 0,
        perKm: 0,
        includedKm: 0,
        minimum: null,
        maximum: null,
        distanceFallbackAmount: 0,
      },
    ]);

  const amountField = (
    index: number,
    key: "fixed" | "perKm" | "distanceFallbackAmount",
    label: string,
    hint: string,
  ) => (
    <NumberField
      id={`rider-pay-${index}-${key}`}
      label={label}
      hint={hint}
      unit={currency}
      value={plans[index][key] ?? 0}
      onChange={(next) => patch(index, { [key]: next ?? 0 })}
    />
  );

  return (
    <div className="space-y-4">
      <SettingsTabHeader
        title={t("title")}
        description={t("description")}
        meta={
          plans.length ? (
            <Badge variant="secondary">
              {t("count", { count: plans.length, max: MAX_PLANS })}
            </Badge>
          ) : undefined
        }
      >
        <p className="text-muted-foreground text-sm">{t("formula")}</p>
      </SettingsTabHeader>

      <RiderPayScheduleSection settings={settings} updateField={updateField} />
      <RiderPayRequestsSection settings={settings} updateField={updateField} />
      <RiderPayNettingSection settings={settings} updateField={updateField} />
      <RiderPayTipsSection settings={settings} updateField={updateField} />
      <RiderPayWalletSection settings={settings} updateField={updateField} />

      {plans.length === 0 ? (
        <Card>
          <CardContent className="text-muted-foreground py-8 text-center text-sm">
            {t("empty")}
          </CardContent>
        </Card>
      ) : null}

      {plans.map((plan, index) => {
        const example = calculateRiderPay(plan as IRiderPayPlan, {
          ...EXAMPLE,
          currency,
        });
        return (
          <Card key={plan.id}>
            <CardHeader className="flex flex-row flex-wrap items-end gap-4 space-y-0">
              <div className="min-w-48 flex-1 space-y-1.5">
                <Label htmlFor={`rider-pay-${index}-name`}>{t("name.label")}</Label>
                <Input
                  id={`rider-pay-${index}-name`}
                  value={plan.name}
                  maxLength={100}
                  aria-invalid={problems[index].noName || undefined}
                  onChange={(event) => patch(index, { name: event.target.value })}
                />
                {problems[index].noName ? (
                  <p className="text-destructive text-xs">{t("name.required")}</p>
                ) : null}
              </div>
              <label className="flex h-9 cursor-pointer items-center gap-2 text-sm">
                <Switch
                  checked={plan.isDefault}
                  aria-label={t("default.label")}
                  onCheckedChange={(value) =>
                    setPlans(
                      plans.map((other, i) => ({
                        ...other,
                        isDefault: value ? i === index : other.isDefault && i !== index,
                      })),
                    )
                  }
                />
                {t("default.label")}
              </label>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-destructive h-9"
                onClick={() => setPlans(plans.filter((_, i) => i !== index))}
              >
                <Trash2 className="size-4" />
                {t("remove")}
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                {amountField(index, "fixed", t("fixed.label"), t("fixed.hint"))}
                <NumberField
                  id={`rider-pay-${index}-commission`}
                  label={t("commission.label")}
                  hint={t("commission.hint")}
                  unit="%"
                  max={100}
                  value={plan.commissionPercent ?? 0}
                  onChange={(next) => patch(index, { commissionPercent: next ?? 0 })}
                />
                {amountField(index, "perKm", t("perKm.label"), t("perKm.hint"))}
                <NumberField
                  id={`rider-pay-${index}-included`}
                  label={t("includedKm.label")}
                  hint={t("includedKm.hint")}
                  unit={t("includedKm.unit")}
                  value={plan.includedKm ?? 0}
                  onChange={(next) => patch(index, { includedKm: next ?? 0 })}
                />
                <NumberField
                  id={`rider-pay-${index}-minimum`}
                  label={t("minimum.label")}
                  hint={t("minimum.hint")}
                  unit={currency}
                  optional
                  value={plan.minimum ?? null}
                  onChange={(next) => patch(index, { minimum: next ?? null })}
                />
                <NumberField
                  id={`rider-pay-${index}-maximum`}
                  label={t("maximum.label")}
                  hint={t("maximum.hint")}
                  unit={currency}
                  optional
                  value={plan.maximum ?? null}
                  onChange={(next) => patch(index, { maximum: next ?? null })}
                />
                {amountField(
                  index,
                  "distanceFallbackAmount",
                  t("fallback.label"),
                  t("fallback.hint"),
                )}
              </div>
              {problems[index].minAboveMax ? (
                <p className="text-destructive text-sm">{t("minAboveMax")}</p>
              ) : null}
              <p className="bg-muted/50 rounded-md px-3 py-2 text-sm">
                {t("example", {
                  km: EXAMPLE.distanceKm,
                  charge: money(EXAMPLE.deliveryCharge),
                  pay: money(example.total),
                })}
              </p>
              <PlanRiderFeeEditor
                riderFee={plan.riderFee}
                currency={currency}
                onChange={(riderFee) => patch(index, { riderFee })}
              />
              <PlanGuaranteesEditor
                idPrefix={`guarantee-${index}`}
                currency={currency}
                guarantees={plan.guarantees ?? []}
                onChange={(next) => patch(index, { guarantees: next })}
              />
            </CardContent>
          </Card>
        );
      })}

      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          disabled={plans.length >= MAX_PLANS}
          onClick={addPlan}
        >
          <Plus className="size-4" />
          {t("add")}
        </Button>
        {plans.length >= MAX_PLANS ? (
          <span className="text-muted-foreground text-sm">{t("limit", { max: MAX_PLANS })}</span>
        ) : null}
      </div>

      <StickySaveFooter
        label={tSettings("saveChanges")}
        isSaving={props.isSaving}
        isDirty={props.isDirty}
        disabled={props.isSaving || !props.isDirty || blocked}
        onSave={props.onSave}
        onDiscard={props.onDiscard}
      />
    </div>
  );
}
