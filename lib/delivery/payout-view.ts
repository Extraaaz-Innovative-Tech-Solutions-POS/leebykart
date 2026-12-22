import { connectDB } from "@/lib/db";
import type { IRiderPayout } from "@/models/rider-payout.model";
import { User } from "@/models/user.model";

const iso = (value: unknown) => (value ? new Date(value as string | number | Date).toISOString() : undefined);

/** A payout as the rider sees it: the money and its progress, none of the store's books. */
export function riderPayoutView(payout: IRiderPayout) {
  return {
    id: String(payout._id),
    number: payout.number,
    amount: payout.amount,
    currency: payout.currency,
    status: payout.status,
    ...(payout.method ? { method: payout.method } : {}),
    ...(payout.reference ? { reference: payout.reference } : {}),
    ...(payout.note ? { note: payout.note } : {}),
    ...(payout.requestedAt ? { requestedAt: iso(payout.requestedAt) } : {}),
    ...(payout.paidAt ? { paidAt: iso(payout.paidAt) } : {}),
    createdAt: iso(payout.createdAt)!,
    history: (payout.history ?? []).map((entry) => ({
      at: iso(entry.at)!,
      status: entry.status,
    })),
  };
}

/** A payout as a manager sees it, with the rider's name and who did what. */
export async function managerPayoutViews(payouts: IRiderPayout[]) {
  await connectDB();
  const ids = [
    ...new Set(
      payouts.flatMap((payout) => [payout.riderId, payout.approvedBy, payout.paidBy, payout.cancelledBy]).filter(Boolean).map(String),
    ),
  ];
  const users = ids.length
    ? await User.find({ _id: { $in: ids } }).select("name email").lean<Array<{ _id: unknown; name?: string; email?: string }>>()
    : [];
  const nameOf = new Map(users.map((user) => [String(user._id), user.name || user.email]));
  return payouts.map((payout) => ({
    id: String(payout._id),
    number: payout.number,
    riderId: String(payout.riderId),
    riderName: nameOf.get(String(payout.riderId)),
    amount: payout.amount,
    currency: payout.currency,
    source: payout.source,
    status: payout.status,
    method: payout.method,
    reference: payout.reference,
    note: payout.note,
    bookSplit: payout.bookSplit,
    scheduleKey: payout.scheduleKey,
    requestedAt: iso(payout.requestedAt),
    approvedAt: iso(payout.approvedAt),
    approvedBy: payout.approvedBy ? nameOf.get(String(payout.approvedBy)) : undefined,
    paidAt: iso(payout.paidAt),
    paidBy: payout.paidBy ? nameOf.get(String(payout.paidBy)) : undefined,
    failedAt: iso(payout.failedAt),
    failureReason: payout.failureReason,
    cancelledAt: iso(payout.cancelledAt),
    cancelledBy: payout.cancelledBy ? nameOf.get(String(payout.cancelledBy)) : undefined,
    createdAt: iso(payout.createdAt)!,
    history: (payout.history ?? []).map((entry) => ({
      at: iso(entry.at)!,
      status: entry.status,
      by: entry.by ? nameOf.get(String(entry.by)) : undefined,
      note: entry.note,
    })),
  }));
}
