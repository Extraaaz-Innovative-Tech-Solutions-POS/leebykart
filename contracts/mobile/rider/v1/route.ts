import * as z from "zod";

/**
 * The way to a job's next stop, drawn on the app's own map (GET
 * /jobs/{id}/route): how far, how long, and the turns. Spoken turn-by-turn
 * stays with the phone's navigation app (Google Maps), which the app opens on
 * the same stop.
 *
 * The stop is the one the store sees next (`stop`): the branch while the parcel
 * is still to be picked up (`pickup`), the customer once the rider has it
 * (`customer`), and the branch again when it goes back (`return`: its attempts
 * ran out, or its order was cancelled).
 *
 * The route comes from Google's Routes API when the store's maps are Google's
 * (`GET /config` → `maps.provider: "google"`), else from an OSRM routing
 * server the store sets up; the keys stay on the server. Draw `path` on the
 * map the store's config describes and print `attribution` with it.
 *
 * Points are `[longitude, latitude]`, longitude first, as in GeoJSON. Answers
 * are kept for a few minutes per job and per spot (about a hundred metres), so
 * asking again while standing still costs the store nothing (a minute at most
 * when the time includes live traffic, `traffic: "live"`).
 */

/** A point on the route: `[longitude, latitude]`, longitude first, as in GeoJSON. */
export const RoutePoint = z.tuple([z.number(), z.number()]);
export type RoutePoint = z.infer<typeof RoutePoint>;

const LAT_LNG = /^\s*-?\d{1,2}(\.\d+)?\s*,\s*-?\d{1,3}(\.\d+)?\s*$/;

export const JobRouteQuery = z.object({
  /**
   * Where the rider is now: `lat,lng` in decimal degrees, latitude first, as
   * the phone reads it (`23.7808,90.4128`).
   */
  from: z
    .string()
    .max(60)
    .regex(LAT_LNG, { message: "Send where the rider is as lat,lng.", abort: true })
    .refine((value) => {
      // The regex has made sure both parts are there.
      const [lat = Number.NaN, lng = Number.NaN] = value.split(",").map(Number);
      return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
    }, "That is not a place on the map."),
});
export type JobRouteQuery = z.infer<typeof JobRouteQuery>;

/** Which stop the route goes to; see the top of this file. */
export const JOB_ROUTE_STOPS = ["pickup", "customer", "return"] as const;
export const JobRouteStop = z.enum(JOB_ROUTE_STOPS);
export type JobRouteStop = z.infer<typeof JobRouteStop>;

/**
 * What a step asks of the rider, for the app to put in its own words.
 * `straight` is also a road that changes its name; `other` is anything the
 * provider names that this list has not (a ferry, say): show `instruction`
 * when there is one.
 */
export const ROUTE_MANEUVERS = [
  "depart",
  "arrive",
  "turn_left",
  "turn_right",
  "slight_left",
  "slight_right",
  "sharp_left",
  "sharp_right",
  "uturn",
  "straight",
  "roundabout",
  "merge",
  "fork_left",
  "fork_right",
  "ramp_left",
  "ramp_right",
  "other",
] as const;
export const RouteManeuver = z.enum(ROUTE_MANEUVERS);
export type RouteManeuver = z.infer<typeof RouteManeuver>;

/**
 * One maneuver and the stretch after it, in order. The first step is `depart`
 * and the last `arrive` (with no distance).
 */
export const RouteStep = z.object({
  maneuver: RouteManeuver,
  /** The provider's own words for the step, in the request's language, when it gives them (Google does, OSRM does not). */
  instruction: z.string().optional(),
  /** The road the step goes along, when the provider names it. */
  roadName: z.string().optional(),
  /** On a `roundabout`: the exit to take, counting from 1, when the provider says. */
  exit: z.number().int().optional(),
  /** Metres from this maneuver to the next. */
  distanceMeters: z.number(),
  /** Seconds from this maneuver to the next, without traffic. */
  durationSeconds: z.number(),
  /** Where the maneuver is. */
  at: RoutePoint,
});
export type RouteStep = z.infer<typeof RouteStep>;

export const JobRoute = z.object({
  stop: JobRouteStop,
  /** The stop's point, for its pin. */
  to: RoutePoint,
  /** The whole route by road. */
  distanceMeters: z.number(),
  /** The whole route's time: with the traffic of now when `traffic` is `live`, else without. */
  durationSeconds: z.number(),
  /**
   * `live`: `durationSeconds` includes the traffic of now (the store asked Google for it in
   * Settings → Maps). `none`: it does not (OSRM never knows it, and Google is asked without
   * it by default).
   */
  traffic: z.enum(["live", "none"]),
  /** The time without traffic, when `traffic` is `live` and Google gives it: compare it with `durationSeconds` to tell a slow road from a slow day. */
  durationWithoutTrafficSeconds: z.number().optional(),
  /** The line to draw, simplified to a few hundred points: decoded, no polyline. */
  path: z.array(RoutePoint),
  steps: z.array(RouteStep),
  /** Print it with the route: "Google", or "© OpenStreetMap contributors". */
  attribution: z.string(),
});
export type JobRoute = z.infer<typeof JobRoute>;

/** The `details` of NO_DESTINATION: which stop has no point. */
export const NoDestinationDetails = z.object({ stop: JobRouteStop });
export type NoDestinationDetails = z.infer<typeof NoDestinationDetails>;

export const JOB_ROUTE_REASONS = [
  /**
   * 503: there is no route right now: the store has no routing service set up,
   * or it failed. Show the stop's pin and open the phone's navigation instead.
   */
  "ROUTE_UNAVAILABLE",
  /**
   * 409: the stop has no point to go to (a branch with no map point, a customer
   * with neither a pin nor an address the map found); `details.stop` says which.
   */
  "NO_DESTINATION",
  /** 409: the job is no longer open (delivered, returned, cancelled): read it again. */
  "JOB_CHANGED",
] as const;
