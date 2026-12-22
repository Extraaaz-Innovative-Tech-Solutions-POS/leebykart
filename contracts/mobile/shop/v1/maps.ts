/**
 * The address search behind checkout's delivery pin (module spec §11, §19).
 * After the address, the app shows a map with a pin: the shopper searches for
 * their address, picks a result, drags the pin to their door (or uses their
 * current location), and the pin goes with the shipping address
 * (`shippingAddress.pin`, addresses.ts).
 *
 *   GET /maps/search?q=      places that match what the shopper typed
 *   GET /maps/place?id=      the point behind a result that came without one
 *   GET /maps/reverse?lat&lng   the address at a point
 *
 * The search runs on the provider the store chose (OpenStreetMap or Google
 * Maps), so the results are the ones the map shows. It answers only while the
 * store asks for pins (`GET /config`'s `maps.deliveryPin` is not `off`): a
 * store that does not has no map at checkout, and these answer MAPS_OFF.
 * Search when the shopper submits, not on every key: OpenStreetMap's search
 * allows one request a second and the store pays for Google's by use.
 */
import * as z from "zod";
import { DeliveryPin } from "./addresses";

/** A place a search found, or a point named. */
export const MapPlace = z.object({
  id: z.string(),
  /** The address as the provider writes it. */
  label: z.string(),
  /** Left out for a result that has to be looked up with `GET /maps/place`. */
  point: DeliveryPin.optional(),
  street: z.string().optional(),
  city: z.string().optional(),
  state: z.string().optional(),
  postalCode: z.string().optional(),
  /** ISO 3166-1 alpha-2. */
  country: z.string().optional(),
});
export type MapPlace = z.infer<typeof MapPlace>;

export const MapSearchQuery = z.object({
  /** What the shopper typed: at least three characters. */
  q: z.string().min(3).max(200),
  /** Prefer places near here (the shopper's location). */
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  /** Prefer places in this country (ISO 3166-1 alpha-2). */
  country: z.string().length(2).optional(),
});
export type MapSearchQuery = z.infer<typeof MapSearchQuery>;

export const MapSearchResult = z.object({
  items: z.array(MapPlace),
});
export type MapSearchResult = z.infer<typeof MapSearchResult>;

export const MapPlaceQuery = z.object({
  /** A `MapPlace.id`. */
  id: z.string().min(1).max(300),
});
export type MapPlaceQuery = z.infer<typeof MapPlaceQuery>;

/** The answer to `GET /maps/place` and `GET /maps/reverse`; `place` is left out when nothing was found. */
export const MapPlaceResult = z.object({
  place: MapPlace.optional(),
});
export type MapPlaceResult = z.infer<typeof MapPlaceResult>;

export const MapReverseQuery = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});
export type MapReverseQuery = z.infer<typeof MapReverseQuery>;

/** GET /maps/coverage: does the store deliver to a point (a pin, or the shopper's location)? */
export const MapCoverageQuery = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});
export type MapCoverageQuery = z.infer<typeof MapCoverageQuery>;

export const MapCoverage = z.object({
  serviceable: z.boolean(),
  /** The delivery zone the point falls in. */
  zoneName: z.string().optional(),
  /** The branch that would serve it. */
  branchName: z.string().optional(),
  /** A rough time to the door, in minutes. */
  etaMinutes: z.number().int().optional(),
});
export type MapCoverage = z.infer<typeof MapCoverage>;

export const MAP_REASONS = [
  /** The store does not ask for a delivery pin, so there is no map search. */
  "MAPS_OFF",
] as const;
