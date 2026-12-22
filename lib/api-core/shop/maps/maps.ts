import {
  MAP_REASONS,
  MapCoverage,
  MapCoverageQuery,
  MapPlaceQuery,
  MapPlaceResult,
  MapReverseQuery,
  MapSearchQuery,
  MapSearchResult,
} from "@/contracts/mobile/shop/v1/maps";
import { defineRoute } from "@/lib/api-core/registry";
import { connectDB } from "@/lib/db";
import { describeCoverage } from "@/lib/delivery/zones";
import { deliveryPinRule, resolveMapsConfig } from "@/lib/maps/config";
import { MapsOffError, placeForCheckout, reverseForCheckout, searchForCheckout } from "@/lib/maps/endpoints";
import { InventoryLocation } from "@/models/inventory-location.model";
import { getSettings } from "@/models/settings.model";

const reasons = { values: MAP_REASONS };

/**
 * GET /maps/search: places that match what the shopper typed, on the
 * provider the store chose (module spec §11). Open to guests — the checkout
 * of a guest has the map too — and limited by the app install or address.
 */
export const mapsSearchRoute = defineRoute({
  id: "maps.search",
  method: "GET",
  path: "/maps/search",
  auth: "none",
  cache: { kind: "private" },
  rateLimit: { bucket: "maps:search", preset: "lenient" },
  demo: "default",
  reasons,
  input: MapSearchQuery,
  output: MapSearchResult,
  handler: async ({ input, locale }) => ({
    items: await searchForCheckout({
      query: input.q,
      country: input.country,
      locale,
      ...(input.lat !== undefined && input.lng !== undefined ? { near: { lat: input.lat, lng: input.lng } } : {}),
    }),
  }),
});

/** GET /maps/place: the point behind a search result that came without one. */
export const mapsPlaceRoute = defineRoute({
  id: "maps.place",
  method: "GET",
  path: "/maps/place",
  auth: "none",
  cache: { kind: "private" },
  rateLimit: { bucket: "maps:place", preset: "lenient" },
  demo: "default",
  reasons,
  input: MapPlaceQuery,
  output: MapPlaceResult,
  handler: async ({ input, locale }) => {
    const place = await placeForCheckout({ id: input.id, locale });
    return place ? { place } : {};
  },
});

/** GET /maps/reverse: the address at a point, for a pin the shopper dragged or their current location. */
export const mapsReverseRoute = defineRoute({
  id: "maps.reverse",
  method: "GET",
  path: "/maps/reverse",
  auth: "none",
  cache: { kind: "private" },
  rateLimit: { bucket: "maps:reverse", preset: "lenient" },
  demo: "default",
  reasons,
  input: MapReverseQuery,
  output: MapPlaceResult,
  handler: async ({ input, locale }) => {
    const place = await reverseForCheckout({ point: { lat: input.lat, lng: input.lng }, locale });
    return place ? { place } : {};
  },
});

/**
 * GET /maps/coverage: does the store deliver to a point, and how soon? The
 * zone, branch and time come from the store's delivery zones and road factor
 * (lib/delivery/zones.ts). Like its siblings it exists only while the store
 * uses pins: otherwise 409 MAPS_OFF.
 */
export const mapsCoverageRoute = defineRoute({
  id: "maps.coverage",
  method: "GET",
  path: "/maps/coverage",
  auth: "none",
  cache: { kind: "private" },
  rateLimit: { bucket: "maps:coverage", preset: "lenient" },
  demo: "default",
  reasons,
  input: MapCoverageQuery,
  output: MapCoverage,
  handler: async ({ input }) => {
    const settings = await getSettings();
    const enabled = Boolean(settings.delivery?.enabled);
    if (deliveryPinRule(resolveMapsConfig(settings.maps), enabled) === "off") throw new MapsOffError();
    await connectDB();
    const rows = await InventoryLocation.find({ isActive: true }).select("name geo").lean();
    return describeCoverage({
      zones: settings.delivery?.zones,
      enabled,
      lat: input.lat,
      lng: input.lng,
      roadFactor: settings.delivery?.roadFactor ?? 1.3,
      branches: rows.map((row) => ({ id: String(row._id), name: row.name, geo: row.geo })),
    });
  },
});
