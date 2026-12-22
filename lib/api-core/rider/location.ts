import { LOCATION_REASONS, LocationReceipt, SendLocationRequest } from "@/contracts/mobile/rider/v1/location";
import { defineRoute } from "@/lib/api-core/registry";
import { requireActiveRider } from "@/lib/delivery/rider-authz";
import { notOnDuty, recordRiderLocations } from "@/lib/delivery/tracking";

/**
 * POST /me/location: the rider's readings while on duty, in batches (module
 * spec §11, §19). Not an Idempotency-Key request: the same batch sent twice
 * changes nothing the second time (a reading is kept once per instant and an
 * older one never replaces a newer), and a rider whose signal drops must be
 * able to flush what the phone saved without ceremony. Answered with the
 * receipt; `tracking: "off"` tells the app the store keeps none.
 */
export const riderLocationRoute = defineRoute({
  id: "me.location.send",
  method: "POST",
  path: "/me/location",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:me:location", preset: "browse" },
  demo: "default",
  reasons: { values: LOCATION_REASONS },
  input: SendLocationRequest,
  output: LocationReceipt,
  handler: async ({ session, input }) => {
    const rider = await requireActiveRider(session);
    if (!rider.onDuty) throw notOnDuty();
    return recordRiderLocations({ riderId: rider.userId, points: input.points });
  },
});
