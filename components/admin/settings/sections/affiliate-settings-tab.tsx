"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { BookOpen, Plus, X } from "lucide-react";
import Link from "@/components/language/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  SettingBlock,
  SettingList,
  SettingRow,
  SettingUnit,
} from "@/components/admin/settings/fields/setting-row";
import { CategorySelect } from "@/components/admin/store-pages/category-select";
import {
  SetupGuide,
  SetupGuideSection,
  SetupGuideSteps,
} from "@/components/admin/setup-guide";
import {
  AFFILIATE_PAYOUT_METHODS,
  isGatewayAccountPayoutMethod,
  type AffiliatePayoutMethod,
} from "@/lib/affiliate/payout-methods";
import { CHECKOUT_GATEWAY_LABELS } from "@/lib/payments/checkout-gateway-ids";
import type { Settings } from "@/components/admin/settings/types";
import { SettingsTabHeader } from "./settings-tab-header";
import { StickySaveFooter } from "./sticky-save-footer";
import { AffiliateLandingCard } from "./affiliate-landing-card";
import { normalizeAffiliateLanding } from "@/lib/affiliate/settings-defaults";

/**
 * A per-currency amount map: add a 3-letter code once, edit or remove its
 * amount after. Used for both the per-order cap (uncapped when absent) and
 * the minimum payout (same shape as `orders.commission.minWithdrawalByCurrency`,
 * see vendor-config-settings-tab.tsx's `MinWithdrawalByCurrency`).
 */
function CurrencyAmountMap(props: {
  value: Record<string, number> | null | undefined;
  disabled: boolean;
  addLabel: string;
  codePlaceholder: string;
  onChange: (next: Record<string, number>) => void;
}) {
  const t = useTranslations("admin.settings.affiliate.currencyLimits");
  const [code, setCode] = useState("");
  // `perOrderCapByCurrency` is stored as `undefined` on purpose when nothing
  // is capped (an empty Map would mean the same thing, but the schema uses
  // absence) — read through `{}` rather than crash on a legitimate value.
  const value = props.value ?? {};
  const entries = Object.entries(value).sort(([a], [b]) => a.localeCompare(b));
  const normalized = code.trim().toUpperCase();
  const canAdd = /^[A-Z]{3}$/.test(normalized) && !(normalized in value);

  return (
    <div className="space-y-3">
      {entries.length > 0 ? (
        <ul className="space-y-2">
          {entries.map(([currency, amount]) => (
            <li key={currency} className="flex items-center justify-between gap-3">
              <span className="font-mono text-sm">{currency}</span>
              <div className="flex items-center gap-2">
                <NumberInput
                  min={0}
                  className="h-9 w-28"
                  value={Number(amount ?? 0)}
                  disabled={props.disabled}
                  whenEmpty={0}
                  aria-label={t("amount", { currency })}
                  onValueChange={(next) =>
                    props.onChange({ ...value, [currency]: next ?? 0 })
                  }
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-9 w-9"
                  disabled={props.disabled}
                  aria-label={t("remove", { currency })}
                  onClick={() => {
                    const next = { ...value };
                    delete next[currency];
                    props.onChange(next);
                  }}
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex items-center gap-2">
        <Input
          value={code}
          maxLength={3}
          placeholder={props.codePlaceholder}
          className="h-9 w-24 font-mono uppercase"
          disabled={props.disabled}
          onChange={(event) => setCode(event.target.value)}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={props.disabled || !canAdd}
          onClick={() => {
            props.onChange({ ...value, [normalized]: 0 });
            setCode("");
          }}
        >
          <Plus className="mr-1.5 h-4 w-4" />
          {props.addLabel}
        </Button>
      </div>
    </div>
  );
}

/**
 * Settings → Affiliate Program: every Phase 1 setting (on/off, applications,
 * the attribution window, platform and category rates, per-order cap,
 * minimum payout, payout day and methods, the store-credit bonus, and the
 * tax-info gate), plus Phase 3's `vendorExtra` rule (on/off, the allowed
 * rate band, the decrease-notice period — off here hides every vendor
 * control on `/vendor/affiliates`) and Phase 4's own affiliate-coupon card
 * (P4-1: whether an affiliate may mint one, its percent, its per-currency
 * cap).
 */
export function AffiliateSettingsTab(props: {
  settings: Settings;
  isSaving: boolean;
  isDirty: boolean;
  updateNestedField: (path: string, value: unknown) => void;
  onSave: () => void | Promise<unknown>;
  onDiscard?: () => void;
}) {
  const t = useTranslations("admin.settings.affiliate");
  const tSettings = useTranslations("admin.settings");
  const tMethod = useTranslations("admin.settings.affiliate.payoutMethod");
  const { settings, isSaving, isDirty, updateNestedField, onSave } = props;
  const affiliate = settings.affiliate;
  const [touchedMethods, setTouchedMethods] = useState(false);

  const categoryRates = affiliate.categoryRates ?? [];
  const duplicateCategoryIds = new Set(
    categoryRates
      .map((row) => row.categoryId)
      .filter((id, index, all) => id && all.indexOf(id) !== index),
  );

  const updateCategoryRate = (index: number, patch: Partial<{ categoryId: string; rate: number }>) => {
    const next = categoryRates.map((row, i) => (i === index ? { ...row, ...patch } : row));
    updateNestedField("affiliate.categoryRates", next);
  };

  const removeCategoryRate = (index: number) => {
    updateNestedField(
      "affiliate.categoryRates",
      categoryRates.filter((_, i) => i !== index),
    );
  };

  const payoutMethods = affiliate.payoutMethods ?? [];
  const noPayoutMethods = payoutMethods.length === 0;
  const vendorExtraRangeInvalid = affiliate.vendorExtra.minRate > affiliate.vendorExtra.maxRate;

  return (
    <div className="space-y-4">
      <SettingsTabHeader
        title={t("title")}
        description={t("description")}
        control={
          <Switch
            className="mt-1"
            checked={affiliate.enabled}
            disabled={isSaving}
            aria-label={t("enabled.title")}
            onCheckedChange={(checked) => updateNestedField("affiliate.enabled", checked)}
          />
        }
      />

      <SetupGuide defaultOpen={affiliate.enabled ? [] : ["setup"]}>
        <SetupGuideSection value="setup" icon={BookOpen} title={t("setupGuide.title")}>
          <SetupGuideSteps
            steps={[
              {
                key: "terms",
                text: t.rich("setupGuide.step1", {
                  link: (chunks) => (
                    <Link
                      href="/admin/online-store/pages/affiliate-terms"
                      className="text-primary font-medium hover:underline"
                    >
                      {chunks}
                    </Link>
                  ),
                }),
              },
              { key: "rates", text: t("setupGuide.step2") },
              { key: "open", text: t("setupGuide.step3") },
            ]}
          />
        </SetupGuideSection>
      </SetupGuide>

      <Card>
        <CardHeader>
          <CardTitle>{t("program.heading")}</CardTitle>
        </CardHeader>
        <CardContent>
          <SettingList>
            <SettingRow
              label={t("applicationsOpen.title")}
              hint={t("applicationsOpen.hint")}
            >
              <Switch
                checked={affiliate.applicationsOpen}
                disabled={isSaving}
                aria-label={t("applicationsOpen.title")}
                onCheckedChange={(checked) =>
                  updateNestedField("affiliate.applicationsOpen", checked)
                }
              />
            </SettingRow>
            <SettingRow
              inputId="attributionWindowDays"
              label={t("attributionWindow.title")}
              hint={t("attributionWindow.hint")}
            >
              <NumberInput
                id="attributionWindowDays"
                min={1}
                max={90}
                className="h-9 w-24"
                value={affiliate.attributionWindowDays}
                disabled={isSaving}
                whenEmpty={30}
                onValueChange={(next) =>
                  updateNestedField("affiliate.attributionWindowDays", next ?? 30)
                }
              />
              <SettingUnit>{t("daysUnit")}</SettingUnit>
            </SettingRow>
            <SettingRow
              inputId="platformRate"
              label={t("platformRate.title")}
              hint={t("platformRate.hint")}
            >
              <NumberInput
                id="platformRate"
                min={0}
                max={50}
                step={0.5}
                className="h-9 w-24"
                value={affiliate.platformRate}
                disabled={isSaving}
                whenEmpty={0}
                onValueChange={(next) => updateNestedField("affiliate.platformRate", next ?? 0)}
              />
              <SettingUnit>%</SettingUnit>
            </SettingRow>
            <SettingRow
              inputId="couponSiteRateFactor"
              label={t("couponSiteFactor.title")}
              hint={t("couponSiteFactor.hint")}
            >
              {/* Stored as a 0–1 factor, shown as a percent of the normal rate. */}
              <NumberInput
                id="couponSiteRateFactor"
                min={0}
                max={100}
                step={5}
                className="h-9 w-24"
                value={Math.round((affiliate.couponSiteRateFactor ?? 0.5) * 10000) / 100}
                disabled={isSaving}
                whenEmpty={0}
                onValueChange={(next) =>
                  updateNestedField("affiliate.couponSiteRateFactor", (next ?? 0) / 100)
                }
              />
              <SettingUnit>%</SettingUnit>
            </SettingRow>
            <SettingRow
              inputId="payoutDayOfMonth"
              label={t("payoutDay.title")}
              hint={t("payoutDay.hint")}
            >
              <NumberInput
                id="payoutDayOfMonth"
                min={1}
                max={28}
                className="h-9 w-24"
                value={affiliate.payoutDayOfMonth}
                disabled={isSaving}
                whenEmpty={5}
                onValueChange={(next) =>
                  updateNestedField("affiliate.payoutDayOfMonth", next ?? 5)
                }
              />
            </SettingRow>
            <SettingRow
              inputId="creditBonusPercent"
              label={t("creditBonus.title")}
              hint={t("creditBonus.hint")}
            >
              <NumberInput
                id="creditBonusPercent"
                min={0}
                max={100}
                className="h-9 w-24"
                value={affiliate.creditBonusPercent}
                disabled={isSaving}
                whenEmpty={0}
                onValueChange={(next) =>
                  updateNestedField("affiliate.creditBonusPercent", next ?? 0)
                }
              />
              <SettingUnit>%</SettingUnit>
            </SettingRow>
            <SettingRow label={t("requireTaxInfo.title")} hint={t("requireTaxInfo.hint")}>
              <Switch
                checked={affiliate.requireTaxInfo}
                disabled={isSaving}
                aria-label={t("requireTaxInfo.title")}
                onCheckedChange={(checked) =>
                  updateNestedField("affiliate.requireTaxInfo", checked)
                }
              />
            </SettingRow>
          </SettingList>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("categoryRates.heading")}</CardTitle>
        </CardHeader>
        <CardContent>
          <SettingBlock label={t("categoryRates.title")} hint={t("categoryRates.hint")}>
            <div className="space-y-3">
              {categoryRates.map((row, index) => {
                const isDuplicate = row.categoryId && duplicateCategoryIds.has(row.categoryId);
                return (
                  <div key={index} className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="min-w-[220px] flex-1">
                        <CategorySelect
                          value={row.categoryId}
                          onChange={(id) => updateCategoryRate(index, { categoryId: id })}
                          modal={false}
                          ariaLabel={t("categoryRates.pickerLabel")}
                        />
                      </div>
                      <NumberInput
                        min={0}
                        max={50}
                        step={0.5}
                        className="h-9 w-24"
                        value={row.rate}
                        disabled={isSaving}
                        whenEmpty={0}
                        aria-label={t("categoryRates.rateLabel")}
                        onValueChange={(next) => updateCategoryRate(index, { rate: next ?? 0 })}
                      />
                      <SettingUnit>%</SettingUnit>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-9 w-9"
                        disabled={isSaving}
                        aria-label={t("categoryRates.remove")}
                        onClick={() => removeCategoryRate(index)}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                    {isDuplicate ? (
                      <p className="text-destructive text-xs">
                        {t("categoryRates.duplicate")}
                      </p>
                    ) : null}
                  </div>
                );
              })}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isSaving}
                onClick={() =>
                  updateNestedField("affiliate.categoryRates", [
                    ...categoryRates,
                    { categoryId: "", rate: affiliate.platformRate },
                  ])
                }
              >
                <Plus className="mr-1.5 h-4 w-4" />
                {t("categoryRates.add")}
              </Button>
            </div>
          </SettingBlock>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("vendorExtra.heading")}</CardTitle>
        </CardHeader>
        <CardContent>
          <SettingList>
            <SettingRow
              label={t("vendorExtra.enabled.title")}
              hint={t("vendorExtra.enabled.hint")}
            >
              <Switch
                checked={affiliate.vendorExtra.enabled}
                disabled={isSaving}
                aria-label={t("vendorExtra.enabled.title")}
                onCheckedChange={(checked) =>
                  updateNestedField("affiliate.vendorExtra.enabled", checked)
                }
              />
            </SettingRow>
            <SettingRow
              inputId="vendorExtraMinRate"
              label={t("vendorExtra.minRate.title")}
              hint={t("vendorExtra.minRate.hint")}
            >
              <NumberInput
                id="vendorExtraMinRate"
                min={0}
                max={100}
                step={0.5}
                className="h-9 w-24"
                value={affiliate.vendorExtra.minRate}
                disabled={isSaving || !affiliate.vendorExtra.enabled}
                whenEmpty={0}
                onValueChange={(next) =>
                  updateNestedField("affiliate.vendorExtra.minRate", next ?? 0)
                }
              />
              <SettingUnit>%</SettingUnit>
            </SettingRow>
            <SettingRow
              inputId="vendorExtraMaxRate"
              label={t("vendorExtra.maxRate.title")}
              hint={t("vendorExtra.maxRate.hint")}
            >
              <NumberInput
                id="vendorExtraMaxRate"
                min={0}
                max={100}
                step={0.5}
                className="h-9 w-24"
                value={affiliate.vendorExtra.maxRate}
                disabled={isSaving || !affiliate.vendorExtra.enabled}
                whenEmpty={40}
                onValueChange={(next) =>
                  updateNestedField("affiliate.vendorExtra.maxRate", next ?? 40)
                }
              />
              <SettingUnit>%</SettingUnit>
            </SettingRow>
            <SettingRow
              inputId="vendorExtraDecreaseNoticeDays"
              label={t("vendorExtra.decreaseNoticeDays.title")}
              hint={t("vendorExtra.decreaseNoticeDays.hint")}
            >
              <NumberInput
                id="vendorExtraDecreaseNoticeDays"
                min={0}
                max={365}
                className="h-9 w-24"
                value={affiliate.vendorExtra.decreaseNoticeDays}
                disabled={isSaving || !affiliate.vendorExtra.enabled}
                whenEmpty={30}
                onValueChange={(next) =>
                  updateNestedField("affiliate.vendorExtra.decreaseNoticeDays", next ?? 30)
                }
              />
              <SettingUnit>{t("daysUnit")}</SettingUnit>
            </SettingRow>
            {affiliate.vendorExtra.minRate > affiliate.vendorExtra.maxRate ? (
              <p className="text-destructive text-xs">{t("vendorExtra.rangeInvalid")}</p>
            ) : null}
          </SettingList>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("currencyLimits.heading")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          <SettingBlock
            label={t("perOrderCap.title")}
            hint={t("perOrderCap.hint")}
          >
            <CurrencyAmountMap
              value={affiliate.perOrderCapByCurrency}
              disabled={isSaving}
              addLabel={t("currencyLimits.add")}
              codePlaceholder="USD"
              onChange={(next) => updateNestedField("affiliate.perOrderCapByCurrency", next)}
            />
          </SettingBlock>
          <SettingBlock
            label={t("minPayout.title")}
            hint={t("minPayout.hint")}
            className="border-t pt-6"
          >
            <CurrencyAmountMap
              value={affiliate.minPayoutByCurrency}
              disabled={isSaving}
              addLabel={t("currencyLimits.add")}
              codePlaceholder="USD"
              onChange={(next) => updateNestedField("affiliate.minPayoutByCurrency", next)}
            />
          </SettingBlock>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("payoutMethods.heading")}</CardTitle>
        </CardHeader>
        <CardContent>
          <SettingBlock label={t("payoutMethods.title")} hint={t("payoutMethods.hint")}>
            <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 lg:grid-cols-4">
              {AFFILIATE_PAYOUT_METHODS.map((method) => (
                <label key={method} className="flex min-w-0 items-center gap-2 text-sm">
                  <Checkbox
                    checked={payoutMethods.includes(method)}
                    disabled={isSaving}
                    onCheckedChange={(checked) => {
                      setTouchedMethods(true);
                      const set = new Set(payoutMethods);
                      if (checked) set.add(method);
                      else set.delete(method);
                      updateNestedField(
                        "affiliate.payoutMethods",
                        AFFILIATE_PAYOUT_METHODS.filter((m) => set.has(m)) as AffiliatePayoutMethod[],
                      );
                    }}
                  />
                  {isGatewayAccountPayoutMethod(method) ? CHECKOUT_GATEWAY_LABELS[method] : tMethod(method)}
                </label>
              ))}
            </div>
            {touchedMethods && noPayoutMethods ? (
              <p className="text-destructive text-xs">{t("payoutMethods.none")}</p>
            ) : null}
          </SettingBlock>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("affiliateCoupon.heading")}</CardTitle>
        </CardHeader>
        <CardContent>
          <SettingList>
            <SettingRow
              label={t("affiliateCoupon.enabled.title")}
              hint={t("affiliateCoupon.enabled.hint")}
            >
              <Switch
                checked={affiliate.affiliateCoupon.enabled}
                disabled={isSaving}
                aria-label={t("affiliateCoupon.enabled.title")}
                onCheckedChange={(checked) =>
                  updateNestedField("affiliate.affiliateCoupon.enabled", checked)
                }
              />
            </SettingRow>
            <SettingRow
              inputId="affiliateCouponPercent"
              label={t("affiliateCoupon.percent.title")}
              hint={t("affiliateCoupon.percent.hint")}
            >
              <NumberInput
                id="affiliateCouponPercent"
                min={0}
                max={100}
                step={0.5}
                className="h-9 w-24"
                value={affiliate.affiliateCoupon.percent}
                disabled={isSaving || !affiliate.affiliateCoupon.enabled}
                whenEmpty={0}
                onValueChange={(next) =>
                  updateNestedField("affiliate.affiliateCoupon.percent", next ?? 0)
                }
              />
              <SettingUnit>%</SettingUnit>
            </SettingRow>
            <SettingBlock
              label={t("affiliateCoupon.maxDiscount.title")}
              hint={t("affiliateCoupon.maxDiscount.hint")}
            >
              <CurrencyAmountMap
                value={affiliate.affiliateCoupon.maxByCurrency}
                disabled={isSaving || !affiliate.affiliateCoupon.enabled}
                addLabel={t("currencyLimits.add")}
                codePlaceholder="USD"
                onChange={(next) =>
                  updateNestedField("affiliate.affiliateCoupon.maxByCurrency", next)
                }
              />
            </SettingBlock>
          </SettingList>
        </CardContent>
      </Card>

      <AffiliateLandingCard
        landing={
          affiliate.landing?.spotlight ? affiliate.landing : normalizeAffiliateLanding(affiliate.landing)
        }
        disabled={isSaving}
        updateNestedField={updateNestedField}
      />

      <StickySaveFooter
        label={tSettings("general.save")}
        isSaving={isSaving}
        isDirty={isDirty}
        disabled={
          isSaving || !isDirty || (touchedMethods && noPayoutMethods) || vendorExtraRangeInvalid
        }
        onSave={onSave}
        onDiscard={props.onDiscard}
      />
    </div>
  );
}
