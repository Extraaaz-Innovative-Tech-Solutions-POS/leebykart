import {
  CONFIGURABLE_ADDRESS_FIELDS,
  normalizeCheckoutSettings,
  type CheckoutContactMode,
  type CheckoutFieldVisibility,
  type CheckoutSettings,
  type ConfigurableAddressField,
} from "@/lib/checkout/checkout-config";

/**
 * The shopper app's checkout (Online Store → Mobile App → Checkout): the
 * website's checkout settings, with the few things the store changed for the
 * app laid over them. What is not set here is the website's, so a change on
 * the website's Checkout reaches the app too; only what the store chose for
 * the app differs.
 *
 * The overrides are the rules of the form, so the quote the app shows and the
 * order the server accepts both read them (`applyAppCheckoutOverrides`).
 *
 * Pure — the admin editor, the checkout routes and the tests read it.
 */

export interface AppCheckoutOverrides {
  /** Off = the app's shoppers must sign in to order. */
  guestCheckout?: boolean;
  /** How the shopper is contacted about the order. */
  contactMode?: CheckoutContactMode;
  /** The order note's box. */
  orderNote?: CheckoutFieldVisibility;
  /** The news-and-offers checkbox. */
  marketingOptIn?: boolean;
  /** The text-message twin of it. */
  smsOptIn?: boolean;
  /** The address fields the store decides the requirement of. */
  fields?: Partial<Record<ConfigurableAddressField, CheckoutFieldVisibility>>;
}

export const APP_CHECKOUT_CONTACT_MODES: readonly CheckoutContactMode[] = [
  "email",
  "phone",
  "email_or_phone",
  "email_and_phone",
];

export const APP_CHECKOUT_VISIBILITIES: readonly CheckoutFieldVisibility[] = [
  "required",
  "optional",
  "hidden",
];

const isVisibility = (value: unknown): value is CheckoutFieldVisibility =>
  (APP_CHECKOUT_VISIBILITIES as readonly unknown[]).includes(value);

const isContactMode = (value: unknown): value is CheckoutContactMode =>
  (APP_CHECKOUT_CONTACT_MODES as readonly unknown[]).includes(value);

/** A stored (or submitted) set of overrides with anything unknown or malformed dropped. */
export function normalizeAppCheckout(raw: unknown): AppCheckoutOverrides {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const overrides: AppCheckoutOverrides = {};
  if (typeof source.guestCheckout === "boolean") overrides.guestCheckout = source.guestCheckout;
  if (isContactMode(source.contactMode)) overrides.contactMode = source.contactMode;
  if (isVisibility(source.orderNote)) overrides.orderNote = source.orderNote;
  if (typeof source.marketingOptIn === "boolean") overrides.marketingOptIn = source.marketingOptIn;
  if (typeof source.smsOptIn === "boolean") overrides.smsOptIn = source.smsOptIn;

  const fields = source.fields && typeof source.fields === "object"
    ? (source.fields as Record<string, unknown>)
    : {};
  const kept: NonNullable<AppCheckoutOverrides["fields"]> = {};
  for (const field of CONFIGURABLE_ADDRESS_FIELDS) {
    if (isVisibility(fields[field])) kept[field] = fields[field];
  }
  if (Object.keys(kept).length > 0) overrides.fields = kept;
  return overrides;
}

export function hasAppCheckoutOverrides(overrides: AppCheckoutOverrides): boolean {
  return Object.keys(overrides).length > 0;
}

/**
 * The checkout settings the app's checkout runs on: the website's, normalized
 * as ever, with the app's overrides over them.
 */
export function applyAppCheckoutOverrides(
  webCheckout: unknown,
  overrides: AppCheckoutOverrides,
): CheckoutSettings {
  const checkout = normalizeCheckoutSettings(webCheckout);
  if (overrides.guestCheckout !== undefined) {
    checkout.accounts.guestCheckout = overrides.guestCheckout;
  }
  if (overrides.contactMode !== undefined) checkout.contact.mode = overrides.contactMode;
  if (overrides.orderNote !== undefined) checkout.orderNote.visibility = overrides.orderNote;
  if (overrides.marketingOptIn !== undefined) {
    checkout.contact.marketingOptIn.enabled = overrides.marketingOptIn;
  }
  if (overrides.smsOptIn !== undefined) checkout.contact.smsOptIn.enabled = overrides.smsOptIn;
  for (const [field, visibility] of Object.entries(overrides.fields ?? {})) {
    checkout.fields[field as ConfigurableAddressField].visibility = visibility;
  }
  return checkout;
}
