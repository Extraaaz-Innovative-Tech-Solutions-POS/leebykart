import "server-only";
import { randomUUID } from "node:crypto";
import { Types, type ClientSession } from "mongoose";
import { Order } from "@/models/order.model";
import { AffiliateCommission } from "@/models/affiliate-commission.model";
import { AffiliateRewardJob } from "@/models/affiliate-reward-job.model";
import { financeQuery, financeSession, financeTransaction } from "@/lib/finance/transaction";
import { getAffiliateSettings } from "@/lib/affiliate/settings";

const RETRY_MS = 15 * 60 * 1000;
const BACKOFF_MS = 60 * 60 * 1000;

export type AffiliateRewardTicket = { orderId: Types.ObjectId; revision: string };

/** Written before attempting commission work, independently of loyalty's retry note. */
export async function queueAffiliateRewards(orderId: string, session?: ClientSession): Promise<AffiliateRewardTicket | null> {
  session ??= financeSession();
  if (!Types.ObjectId.isValid(orderId)) return null;
  const id = new Types.ObjectId(orderId);
  const eligible = await Order.exists({ _id: id, "attribution.affiliateId": { $exists: true }, "attribution.rejectedReason": { $exists: false } }).session(session ?? null);
  if (!eligible) return null;
  const row = await AffiliateRewardJob.findOneAndUpdate(
    { _id: id },
    { $set: { revision: randomUUID(), dueAt: new Date(Date.now() + RETRY_MS), attempts: 0 }, $unset: { lastError: "" } },
    { upsert: true, returnDocument: "after", session },
  ).lean<{ revision: string }>();
  return row ? { orderId: id, revision: row.revision } : null;
}

/** A later refund can queue a newer revision while this attempt is finishing. */
export async function completeAffiliateRewards(ticket: AffiliateRewardTicket, session?: ClientSession): Promise<void> {
  session ??= financeSession();
  await AffiliateRewardJob.deleteOne({ _id: ticket.orderId, revision: ticket.revision }, { session });
}

export async function retryAffiliateRewards(options: { now?: Date; limit?: number } = {}) {
  const now = options.now ?? new Date();
  const jobs = await AffiliateRewardJob.find({ dueAt: { $lte: now } }).sort({ dueAt: 1, _id: 1 })
    .limit(options.limit ?? 100).lean<Array<{ _id: Types.ObjectId; revision: string }>>();
  let recovered = 0;
  let failed = 0;
  for (const job of jobs) {
    const claim = await AffiliateRewardJob.updateOne({ _id: job._id, revision: job.revision, dueAt: { $lte: now } },
      { $set: { dueAt: new Date(now.getTime() + BACKOFF_MS) }, $inc: { attempts: 1 } });
    if (!claim.modifiedCount) continue;
    try {
      const done = await financeTransaction("affiliate:retry-rewards", async () => {
        const current = await financeQuery(AffiliateRewardJob.findById(job._id)).lean<{ revision: string } | null>();
        if (!current) return false;
        // Refunds to existing earnings still settle while the program is off.
        const existing = await financeQuery(AffiliateCommission.exists({ orderId: job._id }));
        if (!existing && !(await getAffiliateSettings()).enabled) return false;
        const { createAffiliateCommissions, syncAffiliateCommissions } = await import("@/lib/affiliate/commissions");
        await createAffiliateCommissions(String(job._id));
        await syncAffiliateCommissions(String(job._id));
        await financeQuery(AffiliateRewardJob.deleteOne({ _id: job._id, revision: current.revision }));
        return true;
      });
      if (done) recovered++;
    } catch (error) {
      failed++;
      await AffiliateRewardJob.updateOne({ _id: job._id, revision: job.revision }, {
        $set: { lastError: (error instanceof Error ? error.message : String(error)).slice(0, 500) },
      });
      console.error("Affiliate rewards retry failed:", String(job._id), error);
    }
  }
  return { checked: jobs.length, recovered, failed };
}
