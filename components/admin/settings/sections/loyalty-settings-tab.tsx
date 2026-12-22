"use client";

import { useTranslations } from "next-intl";
import { ArrowRight } from "lucide-react";
import Link from "@/components/language/link";
import { Button } from "@/components/ui/button";
import { NumberInput } from "@/components/ui/number-input";
import { Switch } from "@/components/ui/switch";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { FeatureGroup } from "@/components/admin/settings/fields/feature-row";
import {
  SettingList,
  SettingRow,
  SettingSwitchItem,
  SettingUnit,
} from "@/components/admin/settings/fields/setting-row";
import {
  DEFAULT_LOYALTY_SPEND_PER_POINT,
  MAX_LOYALTY_SPEND_PER_POINT,
  MIN_LOYALTY_SPEND_PER_POINT,
  isLoyaltyOn,
} from "@/lib/customers/loyalty";
import {
  DEFAULT_LOYALTY_EXPIRY_DAYS,
  DEFAULT_LOYALTY_EXPIRY_REMINDER_DAYS,
  MAX_LOYALTY_EXPIRY_DAYS,
  MAX_LOYALTY_EXPIRY_REMINDER_DAYS,
  MIN_LOYALTY_EXPIRY_DAYS,
  loyaltyExpiryPolicy,
} from "@/lib/loyalty/expiry-rules";
import {
  DEFAULT_LOYALTY_TIER_WINDOW_MONTHS,
  MAX_LOYALTY_TIER_BONUS_PERCENT,
  MAX_LOYALTY_TIER_THRESHOLD,
  MAX_LOYALTY_TIER_WINDOW_MONTHS,
  MIN_LOYALTY_TIER_WINDOW_MONTHS,
  loyaltyTierRules,
} from "@/lib/loyalty/tier-rules";
import {
  DEFAULT_LOYALTY_POINT_VALUE,
  DEFAULT_LOYALTY_REDEEM_MAX_PERCENT,
  DEFAULT_LOYALTY_REDEEM_MIN_POINTS,
  MAX_LOYALTY_POINT_VALUE,
  MIN_LOYALTY_POINT_VALUE,
} from "@/lib/loyalty/redeem";
import {
  DEFAULT_LOYALTY_VENDOR_SHARE_PERCENT,
  MAX_LOYALTY_VENDOR_SHARE_PERCENT,
  MIN_LOYALTY_VENDOR_SHARE_PERCENT,
} from "@/lib/loyalty/vendor-funding";
import { useLoyaltyFundingSellerCount } from "@/hooks/use-loyalty-funding-sellers";
import type { Settings } from "@/components/admin/settings/types";
import { SettingsTabHeader } from "./settings-tab-header";
import { StickySaveFooter } from "./sticky-save-footer";

/**
 * Settings → Loyalty: the programme's switch, then what a point costs and is
 * worth, and the tiers and expiry.
 *
 * The rules are stored in `settings.orders` and used to sit in Order Settings;
 * this page edits only those keys (loyalty-setting-keys.ts). Off, the page is
 * the switch alone: nothing below it does anything until it is on again, and
 * every value is kept as it was (see `isLoyaltyOn`).
 */
export function LoyaltySettingsTab(props: {
  settings: Settings;
  isSaving: boolean;
  isDirty: boolean;
  updateNestedField: (path: string, value: unknown) => void;
  onSave: () => void | Promise<unknown>;
  onDiscard?: () => void;
}) {
  const t = useTranslations("admin.settings.loyalty");
  const tSettings = useTranslations("admin.settings");
  const tTier = useTranslations("customerProfile");
  const { settings, isSaving, isDirty, updateNestedField, onSave } = props;
  const orders = settings.orders;
  const currencyCode = settings.general.defaultCurrency || "USD";
  const enabled = isLoyaltyOn(orders);
  const vendorsOn = Boolean(settings.multiVendorMode?.enabled);
  const redeemOn = orders.loyaltyRedeemEnabled !== false;
  // Sellers who have opted in to paying for points: counted only while the
  // store lets them, which is when the row below is on screen.
  const sellersFundPoints =
    enabled && redeemOn && vendorsOn && orders.loyaltyVendorFundingEnabled === true;
  const fundingSellers = useLoyaltyFundingSellerCount(sellersFundPoints);
  // The tier thresholds and expiry the store runs on, as the server reads them.
  const tierRules = loyaltyTierRules(orders);
  const expiry = loyaltyExpiryPolicy(orders);
  const tierName = (tier: "silver" | "gold" | "platinum") =>
    tTier.has(tier) ? tTier(tier as never) : tier;

  return (
    <div className="space-y-4">
      <SettingsTabHeader
        title={t("title")}
        description={enabled ? t("description") : t("descriptionOff")}
        control={
          <Switch
            className="mt-1"
            checked={enabled}
            aria-label={t("title")}
            onCheckedChange={(on) => updateNestedField("orders.loyaltyEnabled", on)}
          />
        }
      />

      {enabled ? (
        <>
          <Card>
            <CardHeader>
              <CardTitle>{t("earnSpendHeading")}</CardTitle>
            </CardHeader>
            <CardContent>
              <SettingList>
                <SettingRow
                  inputId="loyaltySpendPerPoint"
                  label={t("spendPerPoint")}
                  hint={t("spendPerPointHint", {
                    silver: tierRules.thresholds.silver,
                    gold: tierRules.thresholds.gold,
                    platinum: tierRules.thresholds.platinum,
                  })}
                >
                  <NumberInput
                    id="loyaltySpendPerPoint"
                    className="w-24"
                    min={MIN_LOYALTY_SPEND_PER_POINT}
                    max={MAX_LOYALTY_SPEND_PER_POINT}
                    step={0.01}
                    value={orders.loyaltySpendPerPoint ?? DEFAULT_LOYALTY_SPEND_PER_POINT}
                    whenEmpty={DEFAULT_LOYALTY_SPEND_PER_POINT}
                    onValueChange={(next) =>
                      updateNestedField(
                        "orders.loyaltySpendPerPoint",
                        next ?? DEFAULT_LOYALTY_SPEND_PER_POINT,
                      )
                    }
                  />
                  <SettingUnit>{t("unit", { currency: currencyCode })}</SettingUnit>
                </SettingRow>

                {/* Spending the points at checkout. Earning is not affected by
                    any of it: points keep being earned while spending is off. */}
                <SettingSwitchItem
                  title={t("redeemEnabled")}
                  description={t("redeemEnabledHint")}
                  checked={redeemOn}
                  onCheckedChange={(checked) =>
                    updateNestedField("orders.loyaltyRedeemEnabled", checked)
                  }
                />
                {redeemOn && (
                  <>
                    <SettingRow
                      inputId="loyaltyPointValue"
                      label={t("pointValue")}
                      hint={t("pointValueHint")}
                    >
                      <NumberInput
                        id="loyaltyPointValue"
                        className="w-24"
                        min={MIN_LOYALTY_POINT_VALUE}
                        max={MAX_LOYALTY_POINT_VALUE}
                        step={0.01}
                        value={orders.loyaltyPointValue ?? DEFAULT_LOYALTY_POINT_VALUE}
                        whenEmpty={DEFAULT_LOYALTY_POINT_VALUE}
                        onValueChange={(next) =>
                          updateNestedField(
                            "orders.loyaltyPointValue",
                            next ?? DEFAULT_LOYALTY_POINT_VALUE,
                          )
                        }
                      />
                      <SettingUnit>{currencyCode}</SettingUnit>
                    </SettingRow>
                    <SettingRow
                      inputId="loyaltyRedeemMaxPercent"
                      label={t("redeemMaxPercent")}
                      hint={t("redeemMaxPercentHint")}
                    >
                      <NumberInput
                        id="loyaltyRedeemMaxPercent"
                        className="w-24"
                        min={0}
                        max={100}
                        step={1}
                        value={orders.loyaltyRedeemMaxPercent ?? DEFAULT_LOYALTY_REDEEM_MAX_PERCENT}
                        whenEmpty={DEFAULT_LOYALTY_REDEEM_MAX_PERCENT}
                        onValueChange={(next) =>
                          updateNestedField(
                            "orders.loyaltyRedeemMaxPercent",
                            next ?? DEFAULT_LOYALTY_REDEEM_MAX_PERCENT,
                          )
                        }
                      />
                      <SettingUnit>{t("redeemMaxPercentUnit")}</SettingUnit>
                    </SettingRow>
                    <SettingRow
                      inputId="loyaltyRedeemMinPoints"
                      label={t("redeemMinPoints")}
                      hint={t("redeemMinPointsHint")}
                    >
                      <NumberInput
                        id="loyaltyRedeemMinPoints"
                        className="w-24"
                        min={0}
                        step={1}
                        normalize={Math.trunc}
                        value={orders.loyaltyRedeemMinPoints ?? DEFAULT_LOYALTY_REDEEM_MIN_POINTS}
                        whenEmpty={DEFAULT_LOYALTY_REDEEM_MIN_POINTS}
                        onValueChange={(next) =>
                          updateNestedField(
                            "orders.loyaltyRedeemMinPoints",
                            next ?? DEFAULT_LOYALTY_REDEEM_MIN_POINTS,
                          )
                        }
                      />
                      <SettingUnit>{t("redeemMinPointsUnit")}</SettingUnit>
                    </SettingRow>
                  </>
                )}

                {/* Sellers paying for the points spent on their goods: only a
                    store with sellers has anyone to ask, and a seller opts in
                    themselves (Vendor settings → Payment). */}
                {redeemOn && vendorsOn && (
                  <SettingSwitchItem
                    title={t("vendorFundingEnabled")}
                    description={t("vendorFundingEnabledHint")}
                    checked={orders.loyaltyVendorFundingEnabled === true}
                    onCheckedChange={(checked) =>
                      updateNestedField("orders.loyaltyVendorFundingEnabled", checked)
                    }
                  />
                )}
                {redeemOn && vendorsOn && orders.loyaltyVendorFundingEnabled === true && (
                  <SettingRow
                    inputId="loyaltyVendorSharePercent"
                    label={t("vendorSharePercent")}
                    hint={t("vendorSharePercentHint")}
                  >
                    <NumberInput
                      id="loyaltyVendorSharePercent"
                      className="w-24"
                      min={MIN_LOYALTY_VENDOR_SHARE_PERCENT}
                      max={MAX_LOYALTY_VENDOR_SHARE_PERCENT}
                      step={1}
                      normalize={Math.trunc}
                      value={orders.loyaltyVendorSharePercent ?? DEFAULT_LOYALTY_VENDOR_SHARE_PERCENT}
                      whenEmpty={DEFAULT_LOYALTY_VENDOR_SHARE_PERCENT}
                      onValueChange={(next) =>
                        updateNestedField(
                          "orders.loyaltyVendorSharePercent",
                          next ?? DEFAULT_LOYALTY_VENDOR_SHARE_PERCENT,
                        )
                      }
                    />
                    <SettingUnit>{t("vendorSharePercentUnit")}</SettingUnit>
                  </SettingRow>
                )}
                {sellersFundPoints && (
                  <SettingRow
                    label={t("vendorFundingSellers")}
                    hint={t("vendorFundingSellersHint")}
                  >
                    <Button asChild variant="outline">
                      <Link href="/admin/vendors?loyaltyFunding=yes">
                        {fundingSellers === null
                          ? t("vendorFundingSellersSee")
                          : t("vendorFundingSellersCount", { count: fundingSellers })}
                        <ArrowRight className="size-4 rtl:rotate-180" />
                      </Link>
                    </Button>
                  </SettingRow>
                )}
              </SettingList>
            </CardContent>
          </Card>

          {/* Tiers and expiry. The rules take effect for points granted and
              orders paid from the save on. */}
          <Card>
            <CardHeader>
              <CardTitle>{t("programHeading")}</CardTitle>
              <CardDescription>{t("programDescription")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <FeatureGroup title={t("tiersHeading")}>
                <SettingRow
                  inputId="loyaltyTierWindowMonths"
                  label={t("tierWindowMonths")}
                  hint={t("tierWindowMonthsHint")}
                >
                  <NumberInput
                    id="loyaltyTierWindowMonths"
                    className="w-24"
                    min={MIN_LOYALTY_TIER_WINDOW_MONTHS}
                    max={MAX_LOYALTY_TIER_WINDOW_MONTHS}
                    step={1}
                    normalize={Math.trunc}
                    value={orders.loyaltyTierWindowMonths ?? DEFAULT_LOYALTY_TIER_WINDOW_MONTHS}
                    whenEmpty={DEFAULT_LOYALTY_TIER_WINDOW_MONTHS}
                    onValueChange={(next) =>
                      updateNestedField(
                        "orders.loyaltyTierWindowMonths",
                        next ?? DEFAULT_LOYALTY_TIER_WINDOW_MONTHS,
                      )
                    }
                  />
                  <SettingUnit>{t("tierWindowMonthsUnit")}</SettingUnit>
                </SettingRow>
                {(
                  [
                    ["silver", "loyaltyTierSilverPoints", "loyaltyTierSilverBonus"],
                    ["gold", "loyaltyTierGoldPoints", "loyaltyTierGoldBonus"],
                    ["platinum", "loyaltyTierPlatinumPoints", "loyaltyTierPlatinumBonus"],
                  ] as const
                ).map(([tier, pointsKey, bonusKey]) => (
                  <SettingRow
                    key={tier}
                    inputId={pointsKey}
                    label={tierName(tier)}
                    hint={t("tierRowHint")}
                    align="start"
                  >
                    {/* Two inputs, each with its own unit, one above the other
                        so a long unit in another language wraps inside its
                        own line. */}
                    <div className="grid w-full grid-cols-[auto_1fr] items-center gap-x-2 gap-y-2">
                      <NumberInput
                        id={pointsKey}
                        className="w-24"
                        min={1}
                        max={MAX_LOYALTY_TIER_THRESHOLD}
                        step={1}
                        normalize={Math.trunc}
                        value={tierRules.thresholds[tier]}
                        whenEmpty={tierRules.thresholds[tier]}
                        onValueChange={(next) =>
                          updateNestedField(`orders.${pointsKey}`, next ?? tierRules.thresholds[tier])
                        }
                      />
                      <SettingUnit>{t("tierPointsUnit")}</SettingUnit>
                      <NumberInput
                        id={bonusKey}
                        aria-label={`${tierName(tier)} · ${t("tierBonusUnit")}`}
                        className="w-24"
                        min={0}
                        max={MAX_LOYALTY_TIER_BONUS_PERCENT}
                        step={1}
                        value={tierRules.bonusPercent[tier]}
                        whenEmpty={0}
                        onValueChange={(next) => updateNestedField(`orders.${bonusKey}`, next ?? 0)}
                      />
                      <SettingUnit>{t("tierBonusUnit")}</SettingUnit>
                    </div>
                  </SettingRow>
                ))}
              </FeatureGroup>

              <FeatureGroup title={t("expiryHeading")}>
                <SettingSwitchItem
                  title={t("expiryEnabled")}
                  description={t("expiryEnabledHint")}
                  checked={expiry.enabled}
                  onCheckedChange={(checked) => updateNestedField("orders.loyaltyExpiryEnabled", checked)}
                />
                {expiry.enabled ? (
                  <>
                    <SettingRow
                      inputId="loyaltyExpiryDays"
                      label={t("expiryDays")}
                      hint={t("expiryDaysHint")}
                    >
                      <NumberInput
                        id="loyaltyExpiryDays"
                        className="w-24"
                        min={MIN_LOYALTY_EXPIRY_DAYS}
                        max={MAX_LOYALTY_EXPIRY_DAYS}
                        step={1}
                        normalize={Math.trunc}
                        value={orders.loyaltyExpiryDays ?? DEFAULT_LOYALTY_EXPIRY_DAYS}
                        whenEmpty={DEFAULT_LOYALTY_EXPIRY_DAYS}
                        onValueChange={(next) => {
                          const days = next ?? DEFAULT_LOYALTY_EXPIRY_DAYS;
                          updateNestedField("orders.loyaltyExpiryDays", days);
                          // A reminder has to come before the end.
                          if (expiry.reminderDays >= days) {
                            updateNestedField("orders.loyaltyExpiryReminderDays", Math.max(0, days - 1));
                          }
                        }}
                      />
                      <SettingUnit>{t("expiryDaysUnit")}</SettingUnit>
                    </SettingRow>
                    <SettingRow
                      inputId="loyaltyExpiryReminderDays"
                      label={t("expiryReminderDays")}
                      hint={t("expiryReminderDaysHint")}
                    >
                      <NumberInput
                        id="loyaltyExpiryReminderDays"
                        className="w-24"
                        min={0}
                        max={Math.min(MAX_LOYALTY_EXPIRY_REMINDER_DAYS, Math.max(0, expiry.days - 1))}
                        step={1}
                        normalize={Math.trunc}
                        value={expiry.reminderDays}
                        whenEmpty={DEFAULT_LOYALTY_EXPIRY_REMINDER_DAYS}
                        onValueChange={(next) =>
                          updateNestedField(
                            "orders.loyaltyExpiryReminderDays",
                            next ?? DEFAULT_LOYALTY_EXPIRY_REMINDER_DAYS,
                          )
                        }
                      />
                      <SettingUnit>{t("expiryReminderDaysUnit")}</SettingUnit>
                    </SettingRow>
                  </>
                ) : null}
              </FeatureGroup>
            </CardContent>
          </Card>
        </>
      ) : null}

      <StickySaveFooter
        label={tSettings("general.save")}
        isSaving={isSaving}
        isDirty={isDirty}
        onSave={onSave}
        onDiscard={props.onDiscard}
      />
    </div>
  );
}
