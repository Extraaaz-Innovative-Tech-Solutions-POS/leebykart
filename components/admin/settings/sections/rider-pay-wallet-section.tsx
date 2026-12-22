"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Settings } from "@/components/admin/settings/types";
import { formatList } from "@/lib/intl/list";
import { CHECKOUT_GATEWAY_IDS, CHECKOUT_GATEWAY_LABELS, type CheckoutGatewayId } from "@/lib/payments/checkout-gateway-ids";
import { parsePresets } from "./rider-pay-tips-section";
import { NumberField, SwitchField, type RiderPaySectionProps } from "./rider-pay-fields";
import { SectionStub } from "./section-stub";

/**
 * Which of the store's gateways riders may top up through (every one of them
 * takes a top-up: lib/payments/rider-top-up.ts). The ones switched on in
 * Payments can be ticked, two to a row where the card is wide enough, with a
 * note on one that cannot take a payment yet; the rest are named in one line.
 */
function TopUpGatewaysField(props: { settings: Settings; value: string[]; onChange: (next: string[]) => void }) {
  const t = useTranslations("admin.settings.riderPay.wallet");
  const locale = useLocale();
  const readiness = props.settings._meta?.checkoutGateways;
  const on = CHECKOUT_GATEWAY_IDS.filter((id) => Boolean(props.settings.payment?.[id]?.enabled));
  const off = CHECKOUT_GATEWAY_IDS.filter((id) => !on.includes(id));
  const note = (id: CheckoutGatewayId) => {
    const state = readiness?.[id];
    if (!state || state.ready) return null;
    return state.missing === "currency" ? t("gatewayCurrency", { currency: state.currency }) : t("gatewayKeys");
  };
  // Kept in the gateways' own order, which is the order the app lists them in.
  const toggle = (id: CheckoutGatewayId, checked: boolean) =>
    props.onChange(
      checked
        ? CHECKOUT_GATEWAY_IDS.filter((gateway) => gateway === id || props.value.includes(gateway))
        : props.value.filter((gateway) => gateway !== id),
    );

  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{t("gateways")}</legend>
      {on.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("gatewaysNoneOn")}</p>
      ) : (
        <div className="@container">
          {/* Hairlines are the grid's own background showing through the gaps. */}
          <div className="bg-border grid gap-px overflow-hidden rounded-lg border @lg:grid-cols-2">
            {on.map((id) => {
              const warning = note(id);
              return (
                <label key={id} className="bg-card flex cursor-pointer items-center gap-3 px-4 py-3">
                  <Checkbox
                    checked={props.value.includes(id)}
                    aria-label={t("gatewayAllow", { name: CHECKOUT_GATEWAY_LABELS[id] })}
                    onCheckedChange={(checked) => toggle(id, checked === true)}
                  />
                  <span className="min-w-0 flex-1 text-sm font-medium">{CHECKOUT_GATEWAY_LABELS[id]}</span>
                  {warning ? <span className="text-xs text-amber-700 dark:text-amber-400">{warning}</span> : null}
                </label>
              );
            })}
            {/* An odd count leaves the last cell empty: filled, or it shows as a grey block. */}
            {on.length % 2 === 1 ? <div aria-hidden className="bg-card hidden @lg:block" /> : null}
          </div>
        </div>
      )}
      {off.length > 0 ? (
        <p className="text-muted-foreground text-xs">
          {t("gatewaysOff", { gateways: formatList(off.map((id) => CHECKOUT_GATEWAY_LABELS[id]), locale) })}
        </p>
      ) : null}
      <p className="text-muted-foreground text-xs">{t("gatewaysHint")}</p>
    </fieldset>
  );
}

const TOP_UP_DEFAULTS = { enabled: false, gateways: [] as string[], minimum: 0, maximum: 0, presets: [] as number[] };

/**
 * The balance floor and whether riders may top their wallet up online (PLAN
 * §6.2 M2a). Balance is earnings less cash held. Below the floor a rider gets
 * no new offers until they top up; they keep the jobs they hold.
 */
export function RiderPayWalletSection(props: Partial<RiderPaySectionProps>) {
  const t = useTranslations("admin.settings.riderPay.wallet");
  const { settings, updateField } = props;
  const topUps = { ...TOP_UP_DEFAULTS, ...settings?.riderPay?.topUps };
  const [presets, setPresets] = useState(topUps.presets.join(", "));
  if (!settings || !updateField) {
    return <SectionStub title={t("title")} description={t("stubDescription")} />;
  }

  const currency = settings.general?.defaultCurrency || "USD";
  const floor = settings.riderPay?.wallet?.minimumBalance ?? null;
  const setTopUps = (change: Partial<typeof TOP_UP_DEFAULTS>) => updateField("riderPay.topUps", { ...topUps, ...change });

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="space-y-1.5">
          <Label htmlFor="wallet-floor">{t("floor")}</Label>
          <div className="flex items-center gap-2">
            <Input
              id="wallet-floor"
              className="w-32"
              type="number"
              step="0.01"
              inputMode="decimal"
              placeholder={t("floorPlaceholder")}
              value={floor ?? ""}
              onChange={(event) => {
                const next = event.target.value.trim();
                updateField("riderPay.wallet", { minimumBalance: next === "" || !Number.isFinite(Number(next)) ? null : Number(next) });
              }}
            />
            <span className="text-muted-foreground text-sm">{currency}</span>
          </div>
          <p className="text-muted-foreground text-xs">
            {t("floorHint")}
          </p>
        </div>

        <SwitchField
          id="top-ups-enabled"
          label={t("topUp")}
          hint={t("topUpHint")}
          checked={topUps.enabled}
          onChange={(enabled) => setTopUps({ enabled })}
        />
        {topUps.enabled ? (
          <div className="space-y-4">
            <TopUpGatewaysField
              settings={settings}
              value={topUps.gateways}
              onChange={(gateways) => setTopUps({ gateways })}
            />
            <div className="grid gap-4 sm:grid-cols-3">
              <NumberField
                id="top-ups-minimum"
                label={t("least")}
                hint={t("leastHint")}
                unit={currency}
                value={topUps.minimum}
                onChange={(next) => setTopUps({ minimum: next ?? 0 })}
              />
              <NumberField
                id="top-ups-maximum"
                label={t("most")}
                hint={t("mostHint")}
                unit={currency}
                value={topUps.maximum}
                onChange={(next) => setTopUps({ maximum: next ?? 0 })}
              />
              <div className="space-y-1.5">
                <Label htmlFor="top-ups-presets">{t("amounts")}</Label>
                <Input
                  id="top-ups-presets"
                  inputMode="decimal"
                  placeholder="500, 1000, 2000"
                  value={presets}
                  onChange={(event) => setPresets(event.target.value)}
                  onBlur={() => {
                    const next = parsePresets(presets);
                    setPresets(next.join(", "));
                    setTopUps({ presets: next });
                  }}
                />
                <p className="text-muted-foreground text-xs">{t("amountsHint", { currency })}</p>
              </div>
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
