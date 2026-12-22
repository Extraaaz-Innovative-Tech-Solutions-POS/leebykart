import { ConflictError } from "@/lib/api/errors";

/**
 * The delivery module's switch (`settings.delivery.enabled`, off by default).
 * Off, nothing new is handed to the store's riders: no job is created, by hand
 * or by the dispatch sweep, and none is assigned. A job already on its way is
 * not stranded — its rider can still pick it up, deliver it, record a failed
 * attempt and return it — so switching off mid-day never leaves a parcel
 * nobody may finish.
 */
export function assertDeliveryOn(settings: { delivery?: { enabled?: boolean } | null }): void {
  if (!settings.delivery?.enabled) {
    throw new ConflictError("Rider delivery is switched off.", { reason: "DELIVERY_OFF" });
  }
}
