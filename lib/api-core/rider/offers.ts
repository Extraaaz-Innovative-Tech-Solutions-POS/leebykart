import { DeclineOfferRequest, OfferDeclined, OfferList } from "@/contracts/mobile/rider/v1/offers";
import { Job } from "@/contracts/mobile/rider/v1/jobs";
import { MobileApiError } from "@/lib/api-core/errors";
import { defineRoute } from "@/lib/api-core/registry";
import { buildRiderJobView } from "@/lib/delivery/job-view";
import { acceptOffer, buildJobOffer, declineOffer, listOpenOffers, OfferGoneError } from "@/lib/delivery/offers";
import { requireActiveRider } from "@/lib/delivery/rider-authz";

/**
 * Job offers (Delivery v2, PLAN §4): the offers open to the rider, and their
 * answer to one. The offer lifecycle is lib/delivery/offers.ts; the countdown
 * is the offer's `expiresAt`, on the server's clock.
 */

const ACCEPT_REASONS = { values: ["AT_JOB_LIMIT", "ORDER_CANCELLED"] as const };

export const riderOfferListRoute = defineRoute({
  id: "offers.list",
  method: "GET",
  path: "/offers",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:offers:list", preset: "lenient" },
  demo: "default",
  output: OfferList,
  handler: async ({ session }) => {
    const rider = await requireActiveRider(session);
    const jobs = await listOpenOffers(rider.userId);
    return { items: await Promise.all(jobs.map((job) => buildJobOffer(job, rider.payPlanId))) };
  },
});

export const riderOfferAcceptRoute = defineRoute({
  id: "offers.accept",
  method: "POST",
  path: "/offers/{jobId}/accept",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:offers:accept", preset: "moderate" },
  demo: "default",
  idempotency: "required",
  reasons: ACCEPT_REASONS,
  output: Job,
  handler: async ({ session, params }) => {
    const rider = await requireActiveRider(session);
    try {
      const job = await acceptOffer(params.jobId, rider.userId);
      return await buildRiderJobView(job, rider.payPlanId);
    } catch (error) {
      // Late: the offer lapsed, was withdrawn, or went to another rider.
      if (error instanceof OfferGoneError) throw new MobileApiError(409, "OFFER_EXPIRED", error.message);
      throw error;
    }
  },
});

export const riderOfferDeclineRoute = defineRoute({
  id: "offers.decline",
  method: "POST",
  path: "/offers/{jobId}/decline",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:offers:decline", preset: "moderate" },
  demo: "default",
  idempotency: "required",
  input: DeclineOfferRequest,
  output: OfferDeclined,
  handler: async ({ session, params, input }) => {
    const rider = await requireActiveRider(session);
    await declineOffer(params.jobId, rider.userId, input.reason);
    return { declined: true as const };
  },
});
