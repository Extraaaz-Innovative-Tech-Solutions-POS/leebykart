import * as z from "zod";

/** GET /pay-plan — the rider's own plan, in plain terms. */
export const PayPlan = z.object({
  name: z.string(),
  currency: z.string(),
  fixed: z.number(),
  commissionPercent: z.number(),
  perKm: z.number(),
  includedKm: z.number(),
  minimum: z.number().optional(),
  maximum: z.number().optional(),
});
export type PayPlan = z.infer<typeof PayPlan>;
