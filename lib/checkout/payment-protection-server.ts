import "server-only";

import { getTranslations } from "next-intl/server";
import type { ISettings } from "@/models/settings.model";
import { normalizeCheckoutSettings } from "@/lib/checkout/checkout-config";
import {
  fillProtectionFallback,
  paymentProtectionFactsFrom,
  type PaymentProtectionFacts,
  type ProtectionSay,
} from "@/lib/checkout/payment-protection";
import { resolveCheckoutGatewayReadiness } from "@/lib/payments/checkout-gateways";
import { CHECKOUT_GATEWAY_IDS } from "@/lib/payments/checkout-gateway-ids";
import { resolveReturnPolicy } from "@/lib/returns/return-policy";
import { normalizeContentPagesSettings } from "@/lib/site-config/content-pages-config";

/**
 * The payment protection facts of a store, from its settings document — the
 * same readings checkout (gateway readiness), the return flow (the window)
 * and payouts (the hold) make. See lib/checkout/payment-protection.ts.
 */
export function paymentProtectionFactsFor(
  settings: Partial<ISettings> | null | undefined,
): PaymentProtectionFacts {
  const checkout = normalizeCheckoutSettings(settings?.checkout);
  const readiness = resolveCheckoutGatewayReadiness(settings ?? {});
  const payment = settings?.payment as
    | Record<string, { enabled?: boolean } | undefined>
    | undefined;
  return paymentProtectionFactsFrom({
    settings: checkout.trust.protection,
    // Switched on and able to take the payment: what checkout offers.
    readyGateways: CHECKOUT_GATEWAY_IDS.filter(
      (id) => Boolean(payment?.[id]?.enabled) && readiness[id].ready,
    ),
    // On unless switched off, as checkout reads it.
    cod: payment?.cod?.enabled ?? true,
    returnPolicy: resolveReturnPolicy(settings),
    multiVendor: Boolean(settings?.multiVendorMode?.enabled),
    policyPage: normalizeContentPagesSettings(settings?.contentPages).returns.visible,
  });
}

/** The store's message catalogue for one locale, as `protectionPoints` reads it. */
export async function getProtectionSay(locale: string): Promise<ProtectionSay> {
  const t = await getTranslations({ locale });
  return (key, fallback, values) =>
    t.has(key) ? t(key, values) : fillProtectionFallback(fallback, values);
}
