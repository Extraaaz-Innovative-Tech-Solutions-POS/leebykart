"use client";

import { useTranslations } from "next-intl";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { AlertTriangle, Gift, X } from "lucide-react";
import { BookOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { NumberInput } from "@/components/ui/number-input";
import { Switch } from "@/components/ui/switch";
import {
  SettingList,
  SettingRow,
  SettingUnit,
} from "@/components/admin/settings/fields/setting-row";
import {
  SetupGuide,
  SetupGuideSection,
  SetupGuideSteps,
} from "@/components/admin/setup-guide";
import type { Settings } from "@/components/admin/settings/types";
import { useAppSettings } from "@/providers/app-settings-provider";
import { isLoyaltyOn } from "@/lib/customers/loyalty";
import { SettingsTabHeader } from "./settings-tab-header";
import { StickySaveFooter } from "./sticky-save-footer";

type Referral = Settings["referral"];

/**
 * An amount in the store's own currency, with the code beside the box the way
 * Order Settings shows every other money field. Blank is "nothing set", not
 * zero, and clearing the box removes the key.
 *
 * The store sells in one currency and every order is made in it, so an amount
 * saved for any other currency is never read. This list used to offer "Add
 * currency" and the old defaults seeded BDT; those leftovers are listed only
 * while some exist, each with a remove button, and nothing here can add one.
 */
function CurrencyAmountField(props: {
  id: string;
  value: Record<string, number>;
  storeCurrency: string;
  /** What a blank box means, shown inside it. */
  placeholder?: string;
  /** Shown under the box when the store's own currency has nothing usable set. */
  warning?: string;
  removeLabel: (currency: string) => string;
  amountLabel: (currency: string) => string;
  onChange: (next: Record<string, number>) => void;
}) {
  const storeCurrency = props.storeCurrency.toUpperCase();
  const others = Object.entries(props.value)
    .filter(([currency]) => currency !== storeCurrency)
    .sort(([a], [b]) => a.localeCompare(b));

  return (
    <div className="flex w-full flex-col gap-2">
      <div className="flex items-center gap-2">
        <NumberInput
          id={props.id}
          min={0}
          className="w-28"
          placeholder={props.placeholder}
          value={props.value[storeCurrency]}
          onValueChange={(next) => {
            const updated = { ...props.value };
            if (next === undefined) delete updated[storeCurrency];
            else updated[storeCurrency] = next;
            props.onChange(updated);
          }}
        />
        <SettingUnit>{storeCurrency}</SettingUnit>
      </div>
      {others.map(([currency, amount]) => (
        <div key={currency} className="flex items-center gap-2">
          <NumberInput
            min={0}
            className="w-28"
            value={Number(amount ?? 0)}
            whenEmpty={0}
            aria-label={props.amountLabel(currency)}
            onValueChange={(next) => props.onChange({ ...props.value, [currency]: next ?? 0 })}
          />
          <SettingUnit>{currency}</SettingUnit>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-9 w-9"
            aria-label={props.removeLabel(currency)}
            onClick={() => {
              const next = { ...props.value };
              delete next[currency];
              props.onChange(next);
            }}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      ))}
      {props.warning ? (
        <p className="flex items-start gap-2 text-xs text-amber-600 dark:text-amber-500">
          <AlertTriangle className="mt-px size-3.5 shrink-0" />
          {props.warning}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Settings → Refer & Earn (P2-1).
 *
 * Every customer who qualifies gets their own link from day one — there is
 * no approval queue here the way Affiliate has one — so the one thing this
 * screen must get right before the switch goes on is the money: what the
 * friend saves, what the referrer earns, and how long an unspent reward
 * lasts. The inline guide says so, open until the admin has looked at all
 * three.
 */
export function ReferralSettingsTab(props: {
  settings: Settings;
  isSaving: boolean;
  isDirty: boolean;
  updateNestedField: (path: string, value: unknown) => void;
  onSave: () => void | Promise<unknown>;
  onDiscard?: () => void;
}) {
  const t = useTranslations("admin.settings.referral");
  const tSettings = useTranslations("admin.settings");
  const { settings, updateNestedField } = props;
  const { defaultCurrency } = useAppSettings();
  const referral: Referral = settings.referral;
  const enabled = Boolean(referral?.enabled);
  const storeCurrency = String(defaultCurrency || "").toUpperCase();
  // While the store has loyalty switched off a referrer is rewarded in store
  // credit whatever is stored (D7, `normalizeReferralSettings`); the stored
  // choice is kept for when it is on again.
  const loyaltyOn = isLoyaltyOn(settings.orders);

  const set = (key: string, value: unknown) => updateNestedField(`referral.${key}`, value);

  // A cap or minimum only ever applies in the store's own currency, so amounts
  // saved for other currencies alone do nothing for its orders. Said only when
  // some are set: an empty row for the store's currency is a deliberate "none".
  const otherCurrencyOnly = (map: Record<string, number>) => {
    const others = Object.keys(map).filter((currency) => currency !== storeCurrency);
    return others.length > 0 && !(storeCurrency in map)
      ? t("friendCard.otherCurrencyOnly", { currency: storeCurrency, others: others.join(", ") })
      : undefined;
  };
  // The reward is different: with nothing for the store's currency no reward
  // is ever paid, and the referral just waits, so blank is always a mistake.
  const creditMissing = !(Number(referral.rewardByCurrency[storeCurrency]) > 0)
    ? t("rewardCard.creditMissing", { currency: storeCurrency })
    : undefined;
  // A row is taller than one line only while it carries a warning or a leftover
  // amount for another currency; level the label with the top of the box then.
  const listAlign = (map: Record<string, number>, warning?: string) =>
    warning || Object.keys(map).some((currency) => currency !== storeCurrency) ? "start" : "center";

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
            onCheckedChange={(on) => set("enabled", on)}
          />
        }
      />

      <SetupGuide defaultOpen={enabled ? [] : ["setup"]}>
        <SetupGuideSection value="setup" icon={BookOpen} title={t("guide.title")}>
          <SetupGuideSteps
            steps={[
              { key: "discount", text: t("guide.step1") },
              { key: "reward", text: t("guide.step2") },
              { key: "minimum", text: t("guide.step3") },
            ]}
          />
        </SetupGuideSection>
      </SetupGuide>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Gift className="h-4 w-4" />
            {t("friendCard.title")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <SettingList>
            <SettingRow
              inputId="referralFriendPercent"
              label={t("friendCard.percent")}
              hint={t("friendCard.percentHint")}
            >
              <NumberInput
                id="referralFriendPercent"
                min={0}
                max={100}
                className="w-28"
                value={referral.friendDiscount.percent}
                whenEmpty={0}
                onValueChange={(value) => set("friendDiscount.percent", value ?? 0)}
              />
              <SettingUnit>%</SettingUnit>
            </SettingRow>
            <SettingRow
              inputId="referralMaxDiscount"
              label={t("friendCard.maxByCurrency")}
              hint={t("friendCard.maxByCurrencyHint")}
              align={listAlign(
                referral.friendDiscount.maxByCurrency,
                otherCurrencyOnly(referral.friendDiscount.maxByCurrency),
              )}
            >
              <CurrencyAmountField
                id="referralMaxDiscount"
                value={referral.friendDiscount.maxByCurrency}
                storeCurrency={storeCurrency}
                placeholder={t("friendCard.noLimit")}
                warning={otherCurrencyOnly(referral.friendDiscount.maxByCurrency)}
                removeLabel={(currency) => t("friendCard.remove", { currency })}
                amountLabel={(currency) => t("friendCard.amount", { currency })}
                onChange={(next) => set("friendDiscount.maxByCurrency", next)}
              />
            </SettingRow>
            <SettingRow
              inputId="referralMinOrder"
              label={t("friendCard.minOrderByCurrency")}
              hint={t("friendCard.minOrderByCurrencyHint")}
              align={listAlign(
                referral.friendDiscount.minOrderByCurrency,
                otherCurrencyOnly(referral.friendDiscount.minOrderByCurrency),
              )}
            >
              <CurrencyAmountField
                id="referralMinOrder"
                value={referral.friendDiscount.minOrderByCurrency}
                storeCurrency={storeCurrency}
                placeholder={t("friendCard.noMinimum")}
                warning={otherCurrencyOnly(referral.friendDiscount.minOrderByCurrency)}
                removeLabel={(currency) => t("friendCard.remove", { currency })}
                amountLabel={(currency) => t("friendCard.amount", { currency })}
                onChange={(next) => set("friendDiscount.minOrderByCurrency", next)}
              />
            </SettingRow>
          </SettingList>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("rewardCard.title")}</CardTitle>
        </CardHeader>
        <CardContent>
          <SettingList>
            <SettingRow
              inputId="referralRewardType"
              label={t("rewardCard.type")}
              hint={loyaltyOn ? undefined : t("rewardCard.typeLoyaltyOff")}
            >
              <Select
                value={loyaltyOn ? referral.rewardType : "store_credit"}
                disabled={!loyaltyOn}
                onValueChange={(value) => set("rewardType", value)}
              >
                <SelectTrigger id="referralRewardType" className="w-full max-w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="store_credit">{t("rewardCard.typeCredit")}</SelectItem>
                  {loyaltyOn ? (
                    <SelectItem value="points">{t("rewardCard.typePoints")}</SelectItem>
                  ) : null}
                </SelectContent>
              </Select>
            </SettingRow>
            {referral.rewardType === "points" && loyaltyOn ? (
              <SettingRow inputId="referralRewardPoints" label={t("rewardCard.points")}>
                <NumberInput
                  id="referralRewardPoints"
                  min={0}
                  className="w-28"
                  value={referral.rewardPoints}
                  whenEmpty={0}
                  onValueChange={(value) => set("rewardPoints", value ?? 0)}
                />
              </SettingRow>
            ) : (
              <SettingRow
                inputId="referralRewardCredit"
                label={t("rewardCard.byCurrency")}
                hint={t("rewardCard.byCurrencyHint")}
                align={listAlign(referral.rewardByCurrency, creditMissing)}
              >
                <CurrencyAmountField
                  id="referralRewardCredit"
                  value={referral.rewardByCurrency}
                  storeCurrency={storeCurrency}
                  warning={creditMissing}
                  removeLabel={(currency) => t("friendCard.remove", { currency })}
                  amountLabel={(currency) => t("friendCard.amount", { currency })}
                  onChange={(next) => set("rewardByCurrency", next)}
                />
              </SettingRow>
            )}
            <SettingRow
              inputId="referralCreditExpiry"
              label={t("rewardCard.creditExpiryDays")}
              hint={t("rewardCard.creditExpiryDaysHint")}
            >
              <NumberInput
                id="referralCreditExpiry"
                min={1}
                max={365}
                className="w-28"
                value={referral.creditExpiryDays}
                whenEmpty={90}
                onValueChange={(value) => set("creditExpiryDays", value ?? 90)}
              />
            </SettingRow>
            <SettingRow
              inputId="referralYearlyCap"
              label={t("rewardCard.yearlyCap")}
              hint={t("rewardCard.yearlyCapHint")}
            >
              <NumberInput
                id="referralYearlyCap"
                min={1}
                max={10000}
                className="w-28"
                value={referral.yearlyCap}
                whenEmpty={25}
                onValueChange={(value) => set("yearlyCap", value ?? 25)}
              />
            </SettingRow>
          </SettingList>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("eligibilityCard.title")}</CardTitle>
        </CardHeader>
        <CardContent>
          <SettingList>
            <SettingRow
              inputId="referralMinDelivered"
              label={t("eligibilityCard.minDelivered")}
              hint={t("eligibilityCard.minDeliveredHint")}
            >
              <NumberInput
                id="referralMinDelivered"
                min={0}
                max={50}
                className="w-28"
                value={referral.referrerMinDeliveredOrders}
                whenEmpty={0}
                onValueChange={(value) => set("referrerMinDeliveredOrders", value ?? 0)}
              />
            </SettingRow>
            <SettingRow
              inputId="referralReviewAt"
              label={t("eligibilityCard.reviewAt")}
              hint={t("eligibilityCard.reviewAtHint")}
            >
              <NumberInput
                id="referralReviewAt"
                min={0}
                max={100}
                className="w-28"
                value={referral.fraud.reviewAt}
                whenEmpty={70}
                onValueChange={(value) => set("fraud.reviewAt", value ?? 70)}
              />
            </SettingRow>
            <SettingRow
              inputId="referralDenyAt"
              label={t("eligibilityCard.denyAt")}
              hint={t("eligibilityCard.denyAtHint")}
            >
              <NumberInput
                id="referralDenyAt"
                min={0}
                max={100}
                className="w-28"
                value={referral.fraud.denyAt}
                whenEmpty={85}
                onValueChange={(value) => set("fraud.denyAt", value ?? 85)}
              />
            </SettingRow>
          </SettingList>
        </CardContent>
      </Card>

      <StickySaveFooter
        label={tSettings("general.save")}
        isSaving={props.isSaving}
        isDirty={props.isDirty}
        onSave={props.onSave}
        onDiscard={props.onDiscard}
      />
    </div>
  );
}
