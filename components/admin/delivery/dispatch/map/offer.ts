import { describeApiError } from "@/lib/api/client";

/** "Offer to a nearby rider" calls `POST /api/admin/dispatch/jobs/{id}/offer`. */
export const OFFER_ROUTE_READY = true;

export const offerUrl = (jobId: string): string => `/api/admin/dispatch/jobs/${jobId}/offer`;

/** Why an offer was refused, in the words a dispatcher acts on. */
const OFFER_REFUSAL: Record<string, string> = {
  OFFER_MODE_OFF: "Offers are off. Turn on offer mode in Settings → Delivery.",
  OFFER_OPEN: "This job is already offered to a rider.",
  JOB_CHANGED: "This job changed in the meantime.",
  WRONG_BRANCH: "That rider does not work at this job’s branch.",
  AT_JOB_LIMIT: "That rider already holds as many jobs as they may.",
  DOCUMENT_EXPIRED: "That rider’s documents have expired.",
  DELIVERY_OFF: "Rider delivery is switched off. Turn it on in Settings → Delivery.",
};

export function offerRefusal(error: unknown, fallback: string): string {
  const reason = (error as { details?: { reason?: unknown } })?.details?.reason;
  return (typeof reason === "string" && OFFER_REFUSAL[reason]) || describeApiError(error, fallback);
}
