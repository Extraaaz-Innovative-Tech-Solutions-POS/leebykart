import * as z from "zod";
import { ListQuery, listOf } from "./common";

/** A delivered job whose cash has not been handed in yet. */
export const UnsettledJob = z.object({
  jobId: z.string(),
  orderNumber: z.string().optional(),
  /** What the job's cash still owes. */
  owed: z.number(),
  deliveredAt: z.string().optional(),
});

/** GET /cash: today's picture of what a rider holds. */
export const CashSummary = z.object({
  cashHeld: z.number(),
  currency: z.string(),
  cashLimit: z.number(),
  openJobsWithCash: z.number().int(),
  collectedToday: z.number(),
  handedInToday: z.number(),
  /** Delivered jobs whose cash is not handed in, oldest first. */
  unsettledJobs: z.array(UnsettledJob),
});
export type CashSummary = z.infer<typeof CashSummary>;

export const CashHandover = z.object({
  id: z.string(),
  amount: z.number(),
  currency: z.string(),
  jobIds: z.array(z.string()),
  /** The rider's pay taken out of this handover (the netting switch). */
  nettedPayout: z.number().optional(),
  /** What the rider still held afterwards. */
  shortage: z.number().optional(),
  note: z.string().optional(),
  createdAt: z.string(),
});
export type CashHandover = z.infer<typeof CashHandover>;

export const CashHandoverListQuery = ListQuery;
export const CashHandoverList = listOf(CashHandover);
