import { CashHandoverList, CashHandoverListQuery, CashSummary } from "@/contracts/mobile/rider/v1/cash";
import { defineRoute } from "@/lib/api-core/registry";
import { afterTimeCursor, encodeTimeCursor } from "@/lib/api-core/shop/time-cursor";
import { connectDB } from "@/lib/db";
import { getSettings } from "@/models/settings.model";
import { DeliveryJob, OPEN_DELIVERY_JOB_STATUSES } from "@/models/delivery-job.model";
import { RiderCashHandover } from "@/models/rider-cash-handover.model";
import { RiderProfile } from "@/models/rider-profile.model";
import { requireActiveRider } from "@/lib/delivery/rider-authz";
import { getRiderWallet } from "@/lib/delivery/wallet";
import { walletPeriods } from "@/lib/delivery/earnings";
import { DELIVERY_JOB_STATUS } from "@/models/delivery-job.model";

export const riderCashRoute = defineRoute({
  id: "cash.get",
  method: "GET",
  path: "/cash",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:cash", preset: "lenient" },
  demo: "default",
  output: CashSummary,
  handler: async ({ session }) => {
    const rider = await requireActiveRider(session);
    await connectDB();
    const [wallet, settings, profile, openJobsWithCash, periods, unsettled] = await Promise.all([
      getRiderWallet(rider.userId),
      getSettings(),
      RiderProfile.findOne({ userId: rider.userId }).select("cashLimit").lean(),
      DeliveryJob.countDocuments({
        riderId: rider.userId,
        status: { $in: OPEN_DELIVERY_JOB_STATUSES },
        amountDue: { $gt: 0 },
      }),
      walletPeriods(rider.userId),
      DeliveryJob.find({ riderId: rider.userId, status: DELIVERY_JOB_STATUS.DELIVERED, cashCollected: { $gt: 0 } })
        .sort({ deliveredAt: 1, _id: 1 })
        .select("orderNumber cashCollected cashSettled deliveredAt")
        .limit(200)
        .lean<Array<{ _id: unknown; orderNumber?: string; cashCollected: number; cashSettled?: number; deliveredAt?: Date }>>(),
    ]);
    return {
      cashHeld: wallet.cashHeld,
      currency: wallet.currency || settings.general.defaultCurrency,
      cashLimit: profile?.cashLimit ?? settings.delivery.cashLimit,
      openJobsWithCash,
      collectedToday: periods.today.cashCollected,
      handedInToday: periods.today.cashHandedIn,
      unsettledJobs: unsettled
        .map((job) => ({
          jobId: String(job._id),
          orderNumber: job.orderNumber,
          owed: Math.round((job.cashCollected - (job.cashSettled ?? 0)) * 100) / 100,
          deliveredAt: job.deliveredAt ? new Date(job.deliveredAt).toISOString() : undefined,
        }))
        .filter((job) => job.owed > 0),
    };
  },
});

export const riderCashHandoversRoute = defineRoute({
  id: "cash.handovers.list",
  method: "GET",
  path: "/cash/handovers",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:cash:handovers", preset: "lenient" },
  demo: "default",
  input: CashHandoverListQuery,
  output: CashHandoverList,
  handler: async ({ session, input }) => {
    const rider = await requireActiveRider(session);
    await connectDB();
    const limit = input.limit || 20;
    const query: Record<string, unknown> = { riderId: rider.userId };
    if (input.cursor) Object.assign(query, afterTimeCursor(input.cursor));

    const rows = await RiderCashHandover.find(query)
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .lean();
    const page = rows.slice(0, limit);
    return {
      items: page.map((row) => ({
        id: String(row._id),
        amount: row.amount,
        currency: row.currency,
        jobIds: (row.jobIds || []).map(String),
        ...(row.nettedPayout ? { nettedPayout: row.nettedPayout } : {}),
        ...(row.shortage ? { shortage: row.shortage } : {}),
        note: row.note,
        createdAt: new Date(row.createdAt).toISOString(),
      })),
      nextCursor: rows.length > limit ? encodeTimeCursor(page[page.length - 1]) : null,
    };
  },
});
