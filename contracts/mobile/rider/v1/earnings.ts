import * as z from "zod";

/** GET /earnings?period=day|week|month: the current day, week (Monday to Sunday) or month, in the store's delivery time zone. */
export const EARNINGS_PERIODS = ["day", "week", "month"] as const;
export const EarningsPeriod = z.enum(EARNINGS_PERIODS);

export const EarningsQuery = z.object({ period: EarningsPeriod });
export type EarningsQuery = z.infer<typeof EarningsQuery>;

export const TargetTier = z.object({ deliveries: z.number().int(), bonus: z.number() });

export const Earnings = z.object({
  period: EarningsPeriod,
  /** The period's first instant, and the first instant after it (ISO). */
  from: z.string(),
  to: z.string(),
  currency: z.string(),
  deliveries: z.number().int(),
  km: z.number(),
  /** What was earned, by kind. A deduction is a positive number here, taken off the total. */
  byType: z.object({
    deliveryPay: z.number(),
    attemptPay: z.number(),
    returnPay: z.number(),
    tips: z.number(),
    bonuses: z.number(),
    salary: z.number(),
    deductions: z.number(),
  }),
  total: z.number(),
  /** The rider's plan's target for this kind of period, when it has one. */
  target: z
    .object({
      /** The tier already reached, which pays when the period ends. */
      reached: TargetTier.optional(),
      /** The next tier to reach. */
      next: TargetTier.optional(),
    })
    .optional(),
});
export type Earnings = z.infer<typeof Earnings>;
