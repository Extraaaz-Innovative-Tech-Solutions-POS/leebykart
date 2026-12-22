import type { ISettings } from "@/models/settings.model";
import { applyAppCheckoutOverrides, hasAppCheckoutOverrides } from "./checkout";

/** What the checkout form is held to reads of the store's settings. */
type FormSettings = Pick<ISettings, "checkout" | "sms" | "shipping">;

/**
 * The settings the checkout form of one request is held to: the store's, or —
 * for an order placed from the shopper app, once the store has set anything
 * for the app under Online Store → Mobile App → Checkout — those with the
 * app's overrides laid over its checkout settings. Everything else about the
 * checkout (payments, shipping, stock) is the store's, whoever orders.
 *
 * The website's checkout, and an app whose store changed nothing, get the
 * settings back untouched, and nothing extra is read for them.
 */
export async function checkoutFormSettings<T extends FormSettings>(
  settings: T,
  channel: "app" | undefined,
): Promise<FormSettings> {
  if (channel !== "app") return settings;

  const { getAppStorefront } = await import("./get-app-storefront");
  const { checkout } = await getAppStorefront();
  if (!hasAppCheckoutOverrides(checkout)) return settings;

  return {
    checkout: applyAppCheckoutOverrides(settings.checkout, checkout) as unknown as ISettings["checkout"],
    sms: settings.sms,
    shipping: settings.shipping,
  };
}
