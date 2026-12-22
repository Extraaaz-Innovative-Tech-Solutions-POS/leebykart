/**
 * Job offers (Delivery v2): the store offers a job to a rider, who accepts or
 * declines before it expires, instead of the job being assigned outright.
 *
 *   GET  /offers                     the offers open to the rider now
 *   POST /offers/{jobId}/accept      take the job: the answer is the `Job`
 *   POST /offers/{jobId}/decline     refuse it, with an optional reason
 *
 * Both writes are idempotent. A late accept (the offer expired, or went to
 * another rider) answers 409 `OFFER_EXPIRED`; a decline of an offer that is
 * gone answers as done. The countdown is `expiresAt`, the server's clock, never
 * a timer the app starts itself.
 *
 * A new offer reaches the app as a push of type `job_offered`
 * (`OFFER_PUSH_TYPE`, devices.ts) carrying `data.jobId`; the app opens the offer
 * card and reads `GET /offers`.
 */
import * as z from "zod";
import { JobPay, Job } from "./jobs";

/** The push `type` of a new offer. */
export const OFFER_PUSH_TYPE = "job_offered";

/** One end of an offered trip. `lat` and `lng` are left out when there is no map point. */
export const OfferPlace = z.object({
  name: z.string().optional(),
  area: z.string().optional(),
  addressText: z.string().optional(),
  lat: z.number().optional(),
  lng: z.number().optional(),
});
export type OfferPlace = z.infer<typeof OfferPlace>;

export const JobOffer = z.object({
  jobId: z.string(),
  /** When the offer lapses (ISO 8601), on the server's clock. */
  expiresAt: z.string(),
  pickup: OfferPlace,
  drop: OfferPlace,
  distanceKm: z.number().optional(),
  /** What the customer pays the rider at the door: 0 unless cash on delivery. */
  amountDue: z.number(),
  currency: z.string(),
  /** The rider's pay for the job, when the store's plan shows pay on offers. */
  pay: JobPay.optional(),
});
export type JobOffer = z.infer<typeof JobOffer>;

export const OfferList = z.object({ items: z.array(JobOffer) });
export type OfferList = z.infer<typeof OfferList>;

/** The answer to a successful accept: the job, now the rider's. */
export const AcceptedOffer = Job;
export type AcceptedOffer = z.infer<typeof AcceptedOffer>;

/**
 * Words the app's decline chips send as `reason`. Any short text is accepted;
 * the store reads these as the common ones.
 */
export const OFFER_DECLINE_REASONS = ["too_far", "low_pay", "busy", "vehicle_issue", "other"] as const;

export const DeclineOfferRequest = z.object({
  reason: z.string().max(200).optional(),
});
export type DeclineOfferRequest = z.infer<typeof DeclineOfferRequest>;

export const OfferDeclined = z.object({ declined: z.literal(true) });
export type OfferDeclined = z.infer<typeof OfferDeclined>;
