"use client";

import { useTranslations } from "next-intl";
import { ArrowRight } from "lucide-react";
import Link from "@/components/language/link";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { NativeSelect } from "@/components/ui/native-select";
import { NumberInput } from "@/components/ui/number-input";
import { Switch } from "@/components/ui/switch";
import type { Settings } from "@/components/admin/settings/types";
import {
  SettingList,
  SettingRow,
  SettingSwitchItem,
  SettingUnit,
} from "@/components/admin/settings/fields/setting-row";
import { DeliveryDispatchSection } from "./delivery-dispatch-section";
import { DeliveryZonesSection } from "./delivery-zones-section";
import { StoreCreditCashChangeSection } from "./store-credit-cash-change-section";
import { SettingsTabHeader } from "./settings-tab-header";
import { StickySaveFooter } from "./sticky-save-footer";

const linkClass =
  "text-primary inline-flex items-center gap-1.5 text-sm font-medium hover:underline";

/**
 * Settings → Delivery: the store's own riders (lib/delivery). The switch, how
 * jobs are handed out, and what happens at the door. Off by default; off, no
 * new job is created or assigned, but a parcel already on its way can still
 * be finished (lib/delivery/switch.ts). What riders earn is Settings → Rider
 * pay; the riders themselves and the board are outside settings.
 */
export function DeliverySettingsTab(props: {
  settings: Settings;
  isSaving: boolean;
  isDirty: boolean;
  updateField: (path: string, value: unknown) => void;
  onSave: () => void | Promise<unknown>;
  onDiscard?: () => void;
}) {
  const t = useTranslations("admin.settings.delivery");
  const tSettings = useTranslations("admin.settings");
  const { settings, updateField } = props;
  const delivery = settings.delivery;
  const enabled = delivery?.enabled ?? false;
  const currency = settings.general?.defaultCurrency || "";

  const setWhole = (path: string) => (next: number | undefined) => {
    if (next !== undefined) updateField(path, next);
  };

  return (
    <div className="space-y-4">
      <SettingsTabHeader
        title={t("title")}
        description={t("description")}
        control={
          <Switch
            className="mt-1"
            checked={enabled}
            aria-label={t("title")}
            onCheckedChange={(value) => updateField("delivery.enabled", value)}
          />
        }
      >
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <Link href="/admin/dispatch" className={linkClass}>
            {t("links.dispatch")}
            <ArrowRight className="size-3.5" />
          </Link>
          <Link href="/admin/riders" className={linkClass}>
            {t("links.riders")}
            <ArrowRight className="size-3.5" />
          </Link>
          <Link href="/admin/settings/rider-pay" className={linkClass}>
            {t("links.riderPay")}
            <ArrowRight className="size-3.5" />
          </Link>
        </div>
        {!enabled ? (
          <p className="text-muted-foreground mt-3 text-sm">{t("offNote")}</p>
        ) : null}
      </SettingsTabHeader>

      <DeliveryDispatchSection delivery={delivery} updateField={updateField} />

      <Card>
        <CardHeader>
          <CardTitle>{t("door.title")}</CardTitle>
          <CardDescription>{t("door.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <SettingList>
            <SettingRow
              inputId="delivery-otp"
              label={t("otp.label")}
              hint={t("otp.hint")}
            >
              <NativeSelect
                id="delivery-otp"
                className="w-full"
                value={delivery?.otpRequiredFor ?? "cod"}
                onChange={(event) =>
                  updateField("delivery.otpRequiredFor", event.target.value)
                }
              >
                <option value="cod">{t("otp.cod")}</option>
                <option value="all">{t("otp.all")}</option>
              </NativeSelect>
            </SettingRow>

            <SettingRow
              inputId="delivery-cash-limit"
              label={t("cashLimit.label")}
              hint={t("cashLimit.hint")}
            >
              <NumberInput
                id="delivery-cash-limit"
                min={0}
                step={1}
                className="w-32"
                value={delivery?.cashLimit ?? 0}
                whenEmpty={0}
                onValueChange={setWhole("delivery.cashLimit")}
              />
              {currency ? <SettingUnit>{currency}</SettingUnit> : null}
            </SettingRow>

            <SettingSwitchItem
              title={t("phone.title")}
              description={t("phone.description")}
              checked={delivery?.riderSeesCustomerPhone ?? false}
              onCheckedChange={(value) =>
                updateField("delivery.riderSeesCustomerPhone", value)
              }
            />

            <SettingSwitchItem
              title={t("chat.title")}
              description={t("chat.description")}
              checked={delivery?.riderChat ?? true}
              onCheckedChange={(value) => updateField("delivery.riderChat", value)}
            />
          </SettingList>
        </CardContent>
      </Card>

      <DeliveryZonesSection delivery={delivery} updateField={updateField} />
      <StoreCreditCashChangeSection settings={settings} updateField={updateField} />

      <StickySaveFooter
        label={tSettings("saveChanges")}
        isSaving={props.isSaving}
        isDirty={props.isDirty}
        disabled={props.isSaving || !props.isDirty}
        onSave={props.onSave}
        onDiscard={props.onDiscard}
      />
    </div>
  );
}
