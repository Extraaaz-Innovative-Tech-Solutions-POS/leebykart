import { isUsablePoint, type MapPoint, type MapsProvider, type Place, type RouteSummary, type SearchOptions } from "./types";

/**
 * Google Maps (module spec §11): address autocomplete (Places), the location
 * of an address and the address at a point (Geocoding), and road routes
 * (Routes), all with the store's own server key. The key is sent in a header
 * wherever the API reads one (Places, Routes) so it does not end up in a log;
 * the Geocoding API takes it in the link. Google bills by use, which is why
 * the module caches what it asks (lib/maps/service.ts).
 */
const PLACES = "https://places.googleapis.com/v1";
const GEOCODING = "https://maps.googleapis.com/maps/api/geocode/json";
const ROUTES = "https://routes.googleapis.com/directions/v2:computeRoutes";
const TIMEOUT_MS = 5000;

export interface GoogleOptions {
  serverKey: string;
  /** Ask for routes that include current traffic: Google bills them at a higher rate. */
  trafficAware?: boolean;
}

export interface GoogleDeps {
  /** The global `fetch`, replaced in tests. */
  fetch?: typeof fetch;
}

interface AddressComponent {
  longText?: string;
  shortText?: string;
  long_name?: string;
  short_name?: string;
  types?: string[];
}

const clean = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);

/** The address parts out of Google's components, in either API's spelling. */
function partsOf(components: AddressComponent[] | undefined) {
  const find = (...types: string[]) =>
    components?.find((component) => types.some((type) => component.types?.includes(type)));
  const long = (component?: AddressComponent) => clean(component?.longText ?? component?.long_name);
  const short = (component?: AddressComponent) => clean(component?.shortText ?? component?.short_name);
  const number = long(find("street_number"));
  const route = long(find("route"));
  const street = [number, route].filter(Boolean).join(" ");
  const city = long(find("locality", "postal_town", "sublocality", "administrative_area_level_2"));
  const state = long(find("administrative_area_level_1"));
  const postalCode = long(find("postal_code"));
  const country = short(find("country"));
  return {
    ...(street ? { street } : {}),
    ...(city ? { city } : {}),
    ...(state ? { state } : {}),
    ...(postalCode ? { postalCode } : {}),
    ...(country ? { country: country.toUpperCase() } : {}),
  };
}

export function createGoogleProvider(options: GoogleOptions, deps: GoogleDeps = {}): MapsProvider {
  const send = deps.fetch ?? fetch;

  /** One call to Google. Never throws; null means no answer. */
  const call = async (url: string, init: RequestInit & { fieldMask?: string }): Promise<unknown> => {
    try {
      const { fieldMask, ...rest } = init;
      const response = await send(url, {
        ...rest,
        headers: {
          "X-Goog-Api-Key": options.serverKey,
          ...(fieldMask ? { "X-Goog-FieldMask": fieldMask } : {}),
          ...(rest.body ? { "Content-Type": "application/json" } : {}),
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
      });
      if (!response.ok) return null;
      return await response.json();
    } catch {
      return null;
    }
  };

  const geocodeCall = async (params: Record<string, string | undefined>): Promise<Place | null> => {
    // The Geocoding API takes its key in the link: it does not read the header the newer APIs do.
    const query = new URLSearchParams(
      Object.entries({ ...params, key: options.serverKey }).filter((entry): entry is [string, string] => Boolean(entry[1])),
    );
    const body = (await call(`${GEOCODING}?${query}`, { method: "GET" })) as {
      status?: string;
      results?: Array<{
        place_id?: string;
        formatted_address?: string;
        geometry?: { location?: { lat?: number; lng?: number } };
        address_components?: AddressComponent[];
      }>;
    } | null;
    const hit = body?.status === "OK" ? body.results?.[0] : undefined;
    const lat = hit?.geometry?.location?.lat;
    const lng = hit?.geometry?.location?.lng;
    if (!hit || !clean(hit.formatted_address) || !isUsablePoint(lat, lng)) return null;
    return {
      id: hit.place_id ?? `google:${lat},${lng}`,
      label: hit.formatted_address as string,
      point: { lat: lat as number, lng: lng as number },
      ...partsOf(hit.address_components),
    };
  };

  return {
    name: "google",
    async search(text: string, o: SearchOptions): Promise<Place[]> {
      const body = (await call(`${PLACES}/places:autocomplete`, {
        method: "POST",
        body: JSON.stringify({
          input: text,
          ...(o.language ? { languageCode: o.language } : {}),
          ...(o.countryCode ? { includedRegionCodes: [o.countryCode.toLowerCase()] } : {}),
          ...(o.near && isUsablePoint(o.near.lat, o.near.lng)
            ? { locationBias: { circle: { center: { latitude: o.near.lat, longitude: o.near.lng }, radius: 50000 } } }
            : {}),
        }),
      })) as { suggestions?: Array<{ placePrediction?: { placeId?: string; text?: { text?: string } } }> } | null;
      const limit = Math.min(Math.max(o.limit ?? 5, 1), 10);
      return (body?.suggestions ?? [])
        .map((entry) => entry.placePrediction)
        .filter((prediction): prediction is NonNullable<typeof prediction> => Boolean(prediction?.placeId && clean(prediction.text?.text)))
        .slice(0, limit)
        .map((prediction) => ({ id: prediction.placeId as string, label: prediction.text?.text as string }));
    },
    async place(id: string, language?: string) {
      const query = language ? `?languageCode=${encodeURIComponent(language)}` : "";
      const body = (await call(`${PLACES}/places/${encodeURIComponent(id)}${query}`, {
        method: "GET",
        fieldMask: "id,formattedAddress,location,addressComponents",
      })) as {
        id?: string;
        formattedAddress?: string;
        location?: { latitude?: number; longitude?: number };
        addressComponents?: AddressComponent[];
      } | null;
      const lat = body?.location?.latitude;
      const lng = body?.location?.longitude;
      if (!body || !clean(body.formattedAddress) || !isUsablePoint(lat, lng)) return null;
      return {
        id,
        label: body.formattedAddress as string,
        point: { lat: lat as number, lng: lng as number },
        ...partsOf(body.addressComponents),
      };
    },
    async reverse(point: MapPoint, language?: string) {
      if (!isUsablePoint(point.lat, point.lng)) return null;
      const place = await geocodeCall({ latlng: `${point.lat},${point.lng}`, language });
      return place ? { ...place, point } : null;
    },
    async geocode(query: string, o: SearchOptions = {}) {
      return geocodeCall({ address: query, language: o.language, region: o.countryCode?.toLowerCase() });
    },
    async route(from: MapPoint, to: MapPoint): Promise<RouteSummary | null> {
      if (!isUsablePoint(from.lat, from.lng) || !isUsablePoint(to.lat, to.lng)) return null;
      const waypoint = (p: MapPoint) => ({ location: { latLng: { latitude: p.lat, longitude: p.lng } } });
      const body = (await call(ROUTES, {
        method: "POST",
        fieldMask: "routes.distanceMeters,routes.duration",
        body: JSON.stringify({ origin: waypoint(from), destination: waypoint(to), travelMode: "DRIVE", routingPreference: options.trafficAware ? "TRAFFIC_AWARE" : "TRAFFIC_UNAWARE" }),
      })) as { routes?: Array<{ distanceMeters?: number; duration?: string }> } | null;
      const route = body?.routes?.[0];
      if (!route || typeof route.distanceMeters !== "number") return null;
      const seconds = Number.parseFloat(route.duration ?? "");
      return {
        distanceKm: Math.round((route.distanceMeters / 1000) * 100) / 100,
        durationMinutes: Math.max(1, Math.round((Number.isFinite(seconds) ? seconds : 0) / 60)),
      };
    },
  };
}
