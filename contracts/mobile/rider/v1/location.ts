import * as z from "zod";

/**
 * Sharing the rider's location (module spec §11, §19). While on duty the app
 * sends where the rider is, in batches, to POST /me/location: every 10–15
 * seconds while carrying a parcel and about once a minute otherwise
 * (`RiderMe.tracking`). The rider always sees that sharing is on, Android
 * shows a notification while it runs, and the app explains why it needs the
 * location before the phone asks for permission, as Google Play and the App
 * Store require.
 *
 * The store keeps the latest position of each rider on duty, and the route of
 * each parcel from pickup to delivery. Dispatchers see every rider on duty; a
 * customer sees only their own rider, and only between pickup and delivery.
 * The store can show tracking to dispatch and customers, to dispatch only, or
 * switch it off (`tracking: "off"` in the answer: stop sending).
 */

export const LocationPoint = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  /** Metres, as the phone reports it. */
  accuracy: z.number().min(0).max(100000).optional(),
  /** Metres per second. */
  speed: z.number().min(0).max(200).optional(),
  /** Degrees clockwise from north. */
  heading: z.number().min(0).max(360).optional(),
  /** When the phone took the reading, ISO 8601. */
  at: z.string().max(40),
});
export type LocationPoint = z.infer<typeof LocationPoint>;

export const SendLocationRequest = z.object({
  /** Up to 50 readings, oldest first or not: the server orders them. */
  points: z.array(LocationPoint).min(1).max(50),
});
export type SendLocationRequest = z.infer<typeof SendLocationRequest>;

export const LocationReceipt = z.object({
  /** How many of the readings were fit to keep. */
  accepted: z.number().int(),
  /** `off`: the store keeps no tracking, so the app should stop sending until the next time it reads `/me`. */
  tracking: z.enum(["on", "off"]),
});
export type LocationReceipt = z.infer<typeof LocationReceipt>;

export const LOCATION_REASONS = [
  /** The rider is not on duty: location is shared only while on duty. */
  "NOT_ON_DUTY",
] as const;

/** What the app is told about sharing, in `RiderMe`. */
export const TrackingRules = z.object({
  /** The store tracks riders (dispatch only, or dispatch and customers). */
  enabled: z.boolean(),
  /** Seconds between batches while carrying a parcel. */
  carryingIntervalSeconds: z.number().int(),
  /** Seconds between batches otherwise. */
  idleIntervalSeconds: z.number().int(),
  /** The most readings one request may carry. */
  maxBatch: z.number().int(),
});
export type TrackingRules = z.infer<typeof TrackingRules>;
