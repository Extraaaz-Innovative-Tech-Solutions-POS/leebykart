/**
 * The couriers a carrier picker offers: a returned parcel's, as the shopper
 * posting it or the store handing over a label names it.
 *
 * Typed freely, a carrier came back as "usps", "U.S. Post" or "post office",
 * and only some of those spellings found the courier's tracking page. Picked
 * from a list, the name is one `trackingPageUrl` knows. The store's own
 * couriers come first, as the ones it actually uses; then the built-in ones
 * that take parcels in the store's country — a shopper in Dhaka has no use for
 * Royal Mail. Anything else is still typed in, under "Other".
 *
 * Kept free of server imports: the pickers are handed the finished list, and
 * the country is resolved where the settings are read.
 */

import { countryCodeForValue } from "@/lib/intl/country-availability";
import {
  BUILT_IN_TRACKING_COURIERS,
  type CourierTrackingLink,
} from "@/lib/shipping/tracking-urls";

/** Where each built-in courier takes parcels in. Empty means anywhere. */
const BUILT_IN_COURIER_COUNTRIES: Record<
  (typeof BUILT_IN_TRACKING_COURIERS)[number],
  readonly string[]
> = {
  Shiprocket: ["IN"],
  Steadfast: ["BD"],
  "Blue Dart": ["IN"],
  Delhivery: ["IN"],
  DHL: [],
  FedEx: [],
  UPS: [],
  USPS: ["US"],
  "Royal Mail": ["GB"],
  "Canada Post": ["CA"],
  "Australia Post": ["AU"],
  Aramex: [],
};

/**
 * The store's couriers, then the built-in ones for its country, each named
 * once. With no country known every built-in courier is offered: a longer
 * list is better than one missing the courier the shopper is holding.
 */
export function courierChoices(params: {
  links?: CourierTrackingLink[] | null;
  /** ISO-2. */
  countryCode?: string | null;
}): string[] {
  const seen = new Set<string>();
  const choices: string[] = [];
  const add = (name: string) => {
    const trimmed = name.trim();
    const key = trimmed.toLowerCase();
    if (!trimmed || seen.has(key)) return;
    seen.add(key);
    choices.push(trimmed);
  };

  for (const link of params.links || []) add(String(link?.carrier || ""));

  const country = params.countryCode?.trim().toUpperCase();
  for (const courier of BUILT_IN_TRACKING_COURIERS) {
    const countries = BUILT_IN_COURIER_COUNTRIES[courier];
    if (!country || countries.length === 0 || countries.includes(country)) {
      add(courier);
    }
  }
  return choices;
}

/** The pickers' list for this store, from its settings. */
export function storeCourierChoices(
  settings:
    | {
        shipping?: {
          courierTrackingLinks?: CourierTrackingLink[] | null;
          origin?: { country?: string | null } | null;
        } | null;
      }
    | null
    | undefined,
): string[] {
  return courierChoices({
    links: settings?.shipping?.courierTrackingLinks,
    countryCode: countryCodeForValue(settings?.shipping?.origin?.country),
  });
}
