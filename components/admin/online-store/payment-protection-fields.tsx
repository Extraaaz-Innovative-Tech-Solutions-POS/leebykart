"use client";

import { useLocale, useTranslations } from "next-intl";
import {
  Banknote,
  CircleCheck,
  Lock,
  RotateCcw,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import Link from "@/components/language/link";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { FieldRow } from "@/components/admin/online-store/builder-fields";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import {
  PROTECTION_TEXT_MAX,
  protectionPoints,
  type PaymentProtectionFacts,
  type PaymentProtectionSettings,
  type ProtectionPointKind,
  type ProtectionSay,
} from "@/lib/checkout/payment-protection";

type Translate = (
  key: string,
  fallback: string,
  values?: Record<string, string | number>,
) => string;

/** Where each automatic point comes from, so the admin can change it there. */
const POINT_SOURCES: Partial<
  Record<ProtectionPointKind, { href: string; key: string; fallback: string; icon: LucideIcon }>
> = {
  secure_payment: { href: "/admin/settings/payment", key: "payments", fallback: "Payments", icon: Lock },
  cash_on_delivery: { href: "/admin/settings/payment", key: "payments", fallback: "Payments", icon: Banknote },
  refund: { href: "/admin/settings/orders", key: "orders", fallback: "Order settings", icon: RotateCcw },
  seller_hold: { href: "/admin/settings/marketplace", key: "marketplace", fallback: "Marketplace", icon: Wallet },
};

/**
 * The payment protection group of the Trust & reassurance card: where it
 * shows, the headline, one point of the store's own, and the logos. The
 * other points are read from the store's settings and listed here as they
 * read to a shopper, each linked to where it is changed — they cannot be
 * edited, so they cannot promise what the store does not do.
 */
export function PaymentProtectionFields({
  value,
  facts,
  tf,
  onChange,
}: {
  value: PaymentProtectionSettings;
  /** The store's facts as saved, for the list of what shoppers see. */
  facts: PaymentProtectionFacts | null;
  tf: Translate;
  onChange: (apply: (draft: PaymentProtectionSettings) => void) => void;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const say: ProtectionSay = useFallbackTranslator(t);

  const places = [
    { key: "product", label: tf("trust.protection.onProduct", "Product page") },
    { key: "cart", label: tf("trust.protection.onCart", "Cart") },
    { key: "checkout", label: tf("trust.protection.onCheckout", "Checkout") },
  ] as const;

  const points = facts
    ? protectionPoints(
        { ...facts, headline: value.headline, extraPoint: value.extraPoint },
        { kind: "store" },
        say,
        locale,
      )
    : [];

  return (
    <div className="grid gap-4 border-t pt-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <Label className="text-sm font-semibold">
            {tf("trust.protection.title", "Payment protection")}
          </Label>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {tf(
              "trust.protection.description",
              "Tells shoppers how their money is protected, from your own settings.",
            )}
          </p>
        </div>
        <Switch
          checked={value.enabled}
          onCheckedChange={(checked) =>
            onChange((draft) => {
              draft.enabled = checked;
            })
          }
          aria-label={tf("trust.protection.title", "Payment protection")}
        />
      </div>

      {value.enabled ? (
        <>
          <div className="grid gap-2">
            <Label>{tf("trust.protection.showOn", "Show on")}</Label>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {places.map((place) => (
                <label key={place.key} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={value[place.key]}
                    onCheckedChange={(checked) =>
                      onChange((draft) => {
                        draft[place.key] = checked === true;
                      })
                    }
                  />
                  {place.label}
                </label>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              {tf("trust.protection.appFollows", "The app follows the same choices.")}
            </p>
          </div>

          <FieldRow label={tf("trust.protection.headline", "Headline")}>
            <Input
              value={value.headline}
              maxLength={PROTECTION_TEXT_MAX}
              placeholder={say("protection.headline", "Secure payment and buyer protection")}
              onChange={(event) =>
                onChange((draft) => {
                  draft.headline = event.target.value;
                })
              }
            />
            <p className="text-xs text-muted-foreground">
              {tf(
                "trust.protection.headlineHint",
                "The product page's line. Leave empty to use the built-in translated line.",
              )}
            </p>
          </FieldRow>

          <div className="grid gap-2">
            <Label>{tf("trust.protection.shoppersSee", "What shoppers see")}</Label>
            <ul className="divide-y rounded-lg border">
              {points.map((point) => {
                const source = POINT_SOURCES[point.kind];
                const Icon = source?.icon ?? CircleCheck;
                return (
                  <li key={point.kind} className="flex items-center gap-3 px-3.5 py-2.5 text-sm">
                    <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="font-medium">{point.title}</span>
                      {point.text ? (
                        <span className="block text-xs text-muted-foreground">{point.text}</span>
                      ) : null}
                    </span>
                    {source ? (
                      <Link
                        href={source.href}
                        className="shrink-0 whitespace-nowrap text-xs font-medium text-primary hover:underline"
                      >
                        {tf(`trust.protection.source.${source.key}`, source.fallback)}
                      </Link>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            <p className="text-xs text-muted-foreground">
              {tf(
                "trust.protection.shoppersSeeHint",
                "Built from your saved settings, so it stays true. Change a setting and this list changes with it. A product that can't be returned leaves the refund point out.",
              )}
            </p>
          </div>

          <FieldRow label={tf("trust.protection.extraPoint", "Extra point (optional)")}>
            <Input
              value={value.extraPoint}
              maxLength={PROTECTION_TEXT_MAX}
              placeholder={tf(
                "trust.protection.extraPointPlaceholder",
                "e.g. Every order is checked before it ships.",
              )}
              onChange={(event) =>
                onChange((draft) => {
                  draft.extraPoint = event.target.value;
                })
              }
            />
          </FieldRow>

          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <Label>{tf("trust.protection.logos", "Payment logos")}</Label>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {tf(
                  "trust.protection.logosHint",
                  "Logos of the payment methods you have turned on.",
                )}
              </p>
            </div>
            <Switch
              checked={value.showLogos}
              onCheckedChange={(checked) =>
                onChange((draft) => {
                  draft.showLogos = checked;
                })
              }
              aria-label={tf("trust.protection.logos", "Payment logos")}
            />
          </div>
        </>
      ) : null}
    </div>
  );
}
