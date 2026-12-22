import { getSettings } from "@/models/settings.model";
import { DeliveryJob, type IDeliveryJob, type IExtraDeliveryPay } from "@/models/delivery-job.model";
import { RIDER_WALLET_ENTRY_TYPE, RiderWalletEntry } from "@/models/rider-wallet-entry.model";
import { failedAttemptPay, returnPay } from "./pay-engine";
import { planForRider } from "./rider-plan";
import { postRiderWalletEntry } from "./wallet-ops";

type PaidJob = Pick<IDeliveryJob, "_id" | "orderId" | "riderId" | "book" | "currency"> & Partial<Pick<IDeliveryJob, "attempts" | "returnPay">>;

export async function extraPaySnapshot(riderId: unknown, currency: string, kind: "attempt" | "return"): Promise<IExtraDeliveryPay> {
  const plan = riderId ? await planForRider(riderId, await getSettings()) : null;
  return { amount: plan ? (kind === "attempt" ? failedAttemptPay : returnPay)(plan, currency) : 0, planId: plan?.id, planVersion: plan?.updatedAt };
}

async function pay(job: PaidJob, attemptNumber?: number): Promise<boolean> {
  const attempt = attemptNumber !== undefined;
  const path = attempt ? `attempts.${attemptNumber - 1}.pay` : "returnPay";
  const key = `rider-wallet:${String(job._id)}:${attempt ? `attempt:${attemptNumber}` : "return"}`;
  try {
    if (!job.riderId) return true;
    let snapshot = attempt ? job.attempts?.[attemptNumber - 1]?.pay : job.returnPay;
    // Older events have no terms snapshot: capture it once and read the CAS
    // winner before paying, so a later plan edit never changes a retry.
    if (!snapshot) {
      const paid = await RiderWalletEntry.findOne({ key }).select("amount plan createdAt").lean<{amount:number;plan?:{id?:string;version?:string};createdAt?:Date} | null>();
      const candidate = paid
        ? { amount: paid.amount, planId: paid.plan?.id, planVersion: paid.plan?.version, postedAt: paid.createdAt || new Date() }
        : await extraPaySnapshot(job.riderId, job.currency, attempt ? "attempt" : "return");
      await DeliveryJob.updateOne({ _id: job._id, [path]: { $exists: false } }, { $set: { [path]: candidate } });
      const stored = await DeliveryJob.findById(job._id).lean<IDeliveryJob | null>();
      snapshot = attempt ? stored?.attempts?.[attemptNumber - 1]?.pay : stored?.returnPay;
      if (!snapshot) throw new Error("The extra-pay event could not be read back.");
    }
    if (snapshot.postedAt) return true;
    if (snapshot.amount > 0) {
      await postRiderWalletEntry({ actorId: String(job.riderId), entry: {
        riderId: job.riderId, type: attempt ? RIDER_WALLET_ENTRY_TYPE.ATTEMPT_PAY : RIDER_WALLET_ENTRY_TYPE.RETURN_PAY,
        amount: snapshot.amount, currency: job.currency, earningsDelta: snapshot.amount, cashHeldDelta: 0,
        book: job.book, jobId: job._id, orderId: job.orderId,
        plan: snapshot.planId ? { id: snapshot.planId, version: snapshot.planVersion } : undefined, key,
      } });
    }
    await DeliveryJob.updateOne({ _id: job._id }, { $set: { [`${path}.postedAt`]: new Date() } });
    return true;
  } catch (error) {
    console.error("Rider extra pay remains pending for recovery", job._id, error);
    return false;
  }
}

export async function payForFailedAttempt(job: PaidJob, attemptNumber: number): Promise<void> { await pay(job, attemptNumber); }
export async function payForReturn(job: PaidJob): Promise<void> { await pay(job); }

export async function recoverExtraDeliveryPay(limit = 100, budgetMs = 5000): Promise<void> {
  const deadline = Date.now() + budgetMs;
  const jobs = await DeliveryJob.find({ $or: [
    { attempts: { $elemMatch: { "pay.postedAt": { $exists: false } } } },
    { returnReceivedAt: { $exists: true }, "returnPay.postedAt": { $exists: false } },
  ] }).sort({ updatedAt: 1 }).limit(limit).lean<IDeliveryJob[]>();
  for (const job of jobs) {
    if (Date.now() >= deadline) break;
    for (const [index, attempt] of job.attempts.entries()) {
      if (Date.now() >= deadline) break;
      if (!attempt.pay?.postedAt) await pay(job, index + 1);
    }
    if (job.returnReceivedAt && !job.returnPay?.postedAt) await pay(job);
  }
}
