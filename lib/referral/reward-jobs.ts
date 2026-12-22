import "server-only";
import { randomUUID } from "node:crypto";
import { Types, type ClientSession } from "mongoose";
import { Order } from "@/models/order.model";
import { Referral } from "@/models/referral.model";
import { ReferralRewardJob } from "@/models/referral-reward-job.model";
import { financeQuery, financeSession } from "@/lib/finance/transaction";

export type ReferralRewardTicket = { orderId: Types.ObjectId; revision: string };

export async function queueReferralRewards(orderId: string, session?: ClientSession): Promise<ReferralRewardTicket | null> {
  session ??= financeSession();
  if (!Types.ObjectId.isValid(orderId)) return null;
  const id = new Types.ObjectId(orderId);
  const order = await Order.findById(id).select("customerId guestEmail attribution").session(session ?? null).lean();
  if (!order) return null;
  const email = order.guestEmail?.trim().toLowerCase();
  const identities = [
    ...(order.customerId ? [{ refereeUserId: order.customerId }] : []),
    ...(email ? [{ refereeEmailNorm: email }] : []),
  ];
  const attributed = order.attribution?.program === "referral" && !order.attribution?.rejectedReason;
  if (!attributed && !(await Referral.exists({ $or: [
    { orderId: id }, ...(identities.length ? [{ status: "signed_up" as const, $or: identities }] : []),
  ] }).session(session ?? null))) return null;
  const row = await ReferralRewardJob.findOneAndUpdate({ _id: id }, {
    $set: { revision: randomUUID(), dueAt: new Date(Date.now() + 15 * 60000), attempts: 0 }, $unset: { lastError: "" },
  }, { upsert: true, returnDocument: "after", session }).lean<{ revision: string }>();
  return row ? { orderId: id, revision: row.revision } : null;
}

export async function completeReferralRewards(ticket: ReferralRewardTicket, session?: ClientSession) {
  session ??= financeSession();
  await ReferralRewardJob.deleteOne({ _id: ticket.orderId, revision: ticket.revision }, { session });
}

export async function retryReferralRewards(options: { now?: Date; limit?: number } = {}) {
  const now = options.now ?? new Date();
  const jobs = await financeQuery(ReferralRewardJob.find({ dueAt: { $lte: now } })).sort({ dueAt: 1, _id: 1 })
    .limit(options.limit ?? 100).lean<Array<{ _id: Types.ObjectId; revision: string }>>();
  let recovered = 0, failed = 0;
  for (const job of jobs) {
    const claim = await ReferralRewardJob.updateOne({ _id: job._id, revision: job.revision, dueAt: { $lte: now } },
      { $set: { dueAt: new Date(now.getTime() + 3600000) }, $inc: { attempts: 1 } });
    if (!claim.modifiedCount) continue;
    try {
      const { advanceReferralOnOrderPaid, rejectReferralOnRefundChange } = await import("@/lib/referral/rewards");
      await advanceReferralOnOrderPaid(String(job._id));
      await rejectReferralOnRefundChange(String(job._id));
      await completeReferralRewards({ orderId: job._id, revision: job.revision });
      recovered++;
    } catch (error) {
      failed++;
      await ReferralRewardJob.updateOne({ _id: job._id, revision: job.revision }, {
        $set: { lastError: (error instanceof Error ? error.message : String(error)).slice(0, 500) },
      });
      console.error("Referral: reward reconciliation retry failed", String(job._id), error);
    }
  }
  return { checked: jobs.length, recovered, failed };
}
