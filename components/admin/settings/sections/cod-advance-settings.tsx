"use client";

import { useTranslations } from "next-intl";
import { AlertTriangle } from "lucide-react";
import { Label } from "@/components/ui/label";
import { NumberInput } from "@/components/ui/number-input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  COD_ADVANCE_GATEWAYS,
  COD_ADVANCE_ROUNDING_STEPS,
  codAdvanceGatewayName,
  codAdvanceSettingsProblem,
  resolveCodAdvanceSettings,
  type CodAdvanceGateway,
} from "@/lib/payments/cod-advance-settings";
import type { Settings } from "@/components/admin/settings/types";

type AdvanceSettings = NonNullable<NonNullable<Settings["payment"]>["cod"]>["advance"];

const PATH = "payment.cod.advance";

/**
 * Cash on delivery with an advance, inside the COD card: the shopper pays part
 * online at checkout and the courier collects the rest
 * (lib/payments/cod-advance.ts). Off until switched on; each field shows only
 * where the choice above it needs it.
 */
export function CodAdvanceSettings(props: {
  advance: AdvanceSettings | undefined;
  /** The store's currency, for the amount fields' hints. */
  currency: string;
  /** Which advance gateways the store has switched on. */
  gatewayEnabled: Record<CodAdvanceGateway, boolean>;
  updateNestedField: (path: string, value: unknown) => void;
}) {
  const t = useTranslations("admin.settings.payment.codAdvance");
  const { advance, currency, gatewayEnabled, updateNestedField } = props;
  const set = (key: string, value: unknown) => updateNestedField(`${PATH}.${key}`, value);

  const mode = advance?.mode === "optional" || advance?.mode === "required" ? advance.mode : "off";
  const rule = advance?.rule || "delivery_charge";
  const gateways = advance?.gateways ?? [...COD_ADVANCE_GATEWAYS];
  const resolved = resolveCodAdvanceSettings({ ...advance, mode });
  const problem = codAdvanceSettingsProblem({ ...resolved, mode, gateways: resolved.gateways });
  const enabledChosen = gateways.filter((gateway) => gatewayEnabled[gateway as CodAdvanceGateway]);

  return (
    <div className="space-y-4 border-t pt-4">
      <div className="space-y-1">
        <p className="text-sm font-medium">{t("title")}</p>
        <p className="text-xs text-muted-foreground">{t("description")}</p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="codAdvanceMode">{t("mode")}</Label>
        <Select value={mode} onValueChange={(next) => set("mode", next)}>
          <SelectTrigger id="codAdvanceMode" className="w-full md:w-80">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="off">{t("modeOff")}</SelectItem>
            <SelectItem value="optional">{t("modeOptional")}</SelectItem>
            <SelectItem value="required">{t("modeRequired")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {mode !== "off" ? (
        <>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="codAdvanceRule">{t("rule")}</Label>
              <Select value={rule} onValueChange={(next) => set("rule", next)}>
                <SelectTrigger id="codAdvanceRule" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="delivery_charge">{t("ruleDelivery")}</SelectItem>
                  <SelectItem value="fixed">{t("ruleFixed")}</SelectItem>
                  <SelectItem value="percent">{t("rulePercent")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {rule === "fixed" ? (
              <div className="space-y-2">
                <Label htmlFor="codAdvanceAmount">{t("amount", { currency })}</Label>
                <NumberInput
                  id="codAdvanceAmount"
                  min={0}
                  step="1"
                  value={advance?.amount || 0}
                  whenEmpty={0}
                  onValueChange={(next) => set("amount", next ?? 0)}
                />
              </div>
            ) : rule === "percent" ? (
              <div className="space-y-2">
                <Label htmlFor="codAdvancePercent">{t("percent")}</Label>
                <NumberInput
                  id="codAdvancePercent"
                  min={0}
                  max={100}
                  step="1"
                  value={advance?.percent || 0}
                  whenEmpty={0}
                  onValueChange={(next) => set("percent", next ?? 0)}
                />
              </div>
            ) : null}
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="codAdvanceMinimum">{t("minimum", { currency })}</Label>
              <NumberInput
                id="codAdvanceMinimum"
                min={0}
                step="1"
                value={advance?.minimum || 0}
                whenEmpty={0}
                onValueChange={(next) => set("minimum", next ?? 0)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="codAdvanceMaximum">{t("maximumPercent")}</Label>
              <NumberInput
                id="codAdvanceMaximum"
                min={1}
                max={100}
                step="1"
                value={advance?.maximumPercent || 50}
                whenEmpty={50}
                onValueChange={(next) => set("maximumPercent", next ?? 50)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="codAdvanceRounding">{t("rounding")}</Label>
              <Select
                value={String(advance?.rounding || 1)}
                onValueChange={(next) => set("rounding", Number(next))}
              >
                <SelectTrigger id="codAdvanceRounding" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {COD_ADVANCE_ROUNDING_STEPS.map((step) => (
                    <SelectItem key={step} value={String(step)}>
                      {t("roundingStep", { step, currency })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <p className="-mt-2 text-xs text-muted-foreground">{t("limitsHint")}</p>

          {mode === "optional" ? (
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="codAdvanceRequireRefusals">{t("requireAfterRefusals")}</Label>
                <NumberInput
                  id="codAdvanceRequireRefusals"
                  min={0}
                  step="1"
                  value={advance?.requireAfterRefusals || 0}
                  whenEmpty={0}
                  onValueChange={(next) => set("requireAfterRefusals", Math.floor(next ?? 0))}
                />
                <p className="text-xs text-muted-foreground">{t("requireAfterRefusalsHint")}</p>
              </div>
              <div className="flex items-start justify-between gap-4 rounded-md border p-3">
                <div className="space-y-0.5">
                  <Label htmlFor="codAdvanceFirstOrder">{t("requireOnFirstOrder")}</Label>
                  <p className="text-xs text-muted-foreground">{t("requireOnFirstOrderHint")}</p>
                </div>
                <Switch
                  id="codAdvanceFirstOrder"
                  checked={advance?.requireOnFirstOrder === true}
                  onCheckedChange={(checked) => set("requireOnFirstOrder", checked)}
                />
              </div>
            </div>
          ) : null}

          <div className="grid gap-4 md:grid-cols-3">
            {mode === "optional" ? (
              <div className="space-y-2">
                <Label htmlFor="codAdvanceRequireAbove">{t("requireAtOrAbove", { currency })}</Label>
                <NumberInput
                  id="codAdvanceRequireAbove"
                  min={0}
                  step="1"
                  value={advance?.requireAtOrAbove || 0}
                  whenEmpty={0}
                  onValueChange={(next) => set("requireAtOrAbove", next ?? 0)}
                />
              </div>
            ) : null}
            <div className="space-y-2">
              <Label htmlFor="codAdvanceMinOrder">{t("minOrderTotal", { currency })}</Label>
              <NumberInput
                id="codAdvanceMinOrder"
                min={0}
                step="1"
                value={advance?.minOrderTotal || 0}
                whenEmpty={0}
                onValueChange={(next) => set("minOrderTotal", next ?? 0)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="codAdvanceMaxOrder">{t("maxOrderTotal", { currency })}</Label>
              <NumberInput
                id="codAdvanceMaxOrder"
                min={0}
                step="1"
                value={advance?.maxOrderTotal || 0}
                whenEmpty={0}
                onValueChange={(next) => set("maxOrderTotal", next ?? 0)}
              />
            </div>
          </div>
          <p className="-mt-2 text-xs text-muted-foreground">{t("zeroMeansNone")}</p>

          <div className="space-y-2">
            <Label htmlFor="codAdvanceIncentive">{t("incentiveCredit", { currency })}</Label>
            <NumberInput
              id="codAdvanceIncentive"
              className="md:w-80"
              min={0}
              step="1"
              value={advance?.incentiveCredit || 0}
              whenEmpty={0}
              onValueChange={(next) => set("incentiveCredit", next ?? 0)}
            />
            <p className="text-xs text-muted-foreground">{t("incentiveCreditHint")}</p>
          </div>

          <div className="flex items-start justify-between gap-4">
            <div className="space-y-0.5">
              <Label htmlFor="codAdvanceCustom">{t("allowCustomAmount")}</Label>
              <p className="text-xs text-muted-foreground">{t("allowCustomAmountHint")}</p>
            </div>
            <Switch
              id="codAdvanceCustom"
              checked={advance?.allowCustomAmount === true}
              onCheckedChange={(checked) => set("allowCustomAmount", checked)}
            />
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t("gateways")}</legend>
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              {COD_ADVANCE_GATEWAYS.map((gateway) => (
                <label key={gateway} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={gateways.includes(gateway)}
                    onCheckedChange={(checked) =>
                      set(
                        "gateways",
                        checked
                          ? [...new Set([...gateways, gateway])]
                          : gateways.filter((entry) => entry !== gateway),
                      )
                    }
                  />
                  {gateway === "card" ? t("gateway.card") : codAdvanceGatewayName(gateway)}
                  {!gatewayEnabled[gateway] ? (
                    <span className="text-xs text-muted-foreground">{t("gatewayOff")}</span>
                  ) : null}
                </label>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{t("gatewaysHint")}</p>
          </fieldset>

          <div className="space-y-2">
            <Label htmlFor="codAdvanceRefusal">{t("refusalPolicy")}</Label>
            <Select
              value={advance?.refusalPolicy || "refund_full"}
              onValueChange={(next) => set("refusalPolicy", next)}
            >
              <SelectTrigger id="codAdvanceRefusal" className="w-full md:w-96">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="refund_full">{t("refusalRefundFull")}</SelectItem>
                <SelectItem value="deduct_delivery">{t("refusalDeductDelivery")}</SelectItem>
                <SelectItem value="manual">{t("refusalManual")}</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              {advance?.refusalPolicy === "deduct_delivery"
                ? t("refusalDeductDeliveryHint")
                : t("refusalHint")}
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="codAdvanceExplanation">{t("explanation")}</Label>
            <Textarea
              id="codAdvanceExplanation"
              rows={2}
              maxLength={500}
              value={advance?.explanation || ""}
              placeholder={t("explanationPlaceholder")}
              onChange={(event) => set("explanation", event.target.value)}
            />
          </div>

          {problem || enabledChosen.length === 0 ? (
            <p className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              {problem === "amount_required"
                ? t("problem.amount_required")
                : problem === "percent_required"
                  ? t("problem.percent_required")
                  : problem === "no_gateway"
                    ? t("problem.no_gateway")
                    : t("problem.no_enabled_gateway")}
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
