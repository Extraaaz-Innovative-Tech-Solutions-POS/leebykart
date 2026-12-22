import { ConflictError } from "@/lib/api/errors";
import { getSettings } from "@/models/settings.model";
import { deliveryPinRule, resolveMapsConfig } from "./config";
import { getMapsService, type MapsService } from "./service";
import { readPin } from "./pin";
import type { MapPoint, Place } from "./types";

/**
 * The address search behind the checkout's map (module spec §11, §19): the
 * shopper types an address, picks a result, and the map shows a pin they can
 * drag to their door; or they use their current location and the pin names
 * itself. The website and the shopper app both read it here.
 *
 * It exists only while the store uses pins (Settings → Maps, with rider
 * delivery on): otherwise anyone could spend the store's map quota through it.
 * It never throws for a provider's failure — a search that finds nothing is an
 * empty list, and the shopper types the address as before.
 */
export class MapsOffError extends ConflictError {
  constructor() {
    super("This store does not ask for a delivery pin.", { reason: "MAPS_OFF" });
  }
}

/** A place as the website and the apps are sent it. */
export interface PlaceView {
  id: string;
  label: string;
  point?: MapPoint;
  street?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
}

export function placeView(place: Place): PlaceView {
  const point = readPin(place.point);
  return {
    id: place.id,
    label: place.label,
    ...(point ? { point } : {}),
    ...(place.street ? { street: place.street } : {}),
    ...(place.city ? { city: place.city } : {}),
    ...(place.state ? { state: place.state } : {}),
    ...(place.postalCode ? { postalCode: place.postalCode } : {}),
    ...(place.country ? { country: place.country } : {}),
  };
}

/** The maps service, once the store has pins on: else `MapsOffError`. */
async function checkoutMaps(): Promise<MapsService> {
  const settings = await getSettings();
  const config = resolveMapsConfig(settings.maps);
  if (deliveryPinRule(config, Boolean(settings.delivery?.enabled)) === "off") throw new MapsOffError();
  return getMapsService(settings);
}

/** `en-GB` → `en`: the language a provider is asked to answer in. */
const languageOf = (locale: string | undefined) => (locale ? locale.split("-")[0] : undefined);

export async function searchForCheckout(params: {
  query: string;
  near?: MapPoint;
  country?: string;
  locale?: string;
}): Promise<PlaceView[]> {
  const maps = await checkoutMaps();
  const found = await maps.search(params.query, {
    limit: 5,
    language: languageOf(params.locale),
    countryCode: params.country,
    near: readPin(params.near),
  });
  return found.map(placeView);
}

/** A search result that came without its point (Google's autocomplete), as a point. */
export async function placeForCheckout(params: { id: string; locale?: string }): Promise<PlaceView | null> {
  const place = await (await checkoutMaps()).place(params.id, languageOf(params.locale));
  return place ? placeView(place) : null;
}

/** The address at a point the shopper dragged the pin to, or where they are. */
export async function reverseForCheckout(params: { point: MapPoint; locale?: string }): Promise<PlaceView | null> {
  const place = await (await checkoutMaps()).reverse(params.point, languageOf(params.locale));
  return place ? placeView(place) : null;
}
