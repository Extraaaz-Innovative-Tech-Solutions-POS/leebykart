import {
  Payout,
  PayoutList,
  PayoutListQuery,
  PAYOUT_REASONS,
  RequestPayoutRequest,
} from "@/contracts/mobile/rider/v1/payouts";
import { defineRoute } from "@/lib/api-core/registry";
import { afterTimeCursor, encodeTimeCursor } from "@/lib/api-core/shop/time-cursor";
import { NotFoundError } from "@/lib/api/errors";
import { connectDB } from "@/lib/db";
import { cancelPayout, requestPayout } from "@/lib/delivery/payouts";
import { riderPayoutView } from "@/lib/delivery/payout-view";
import { requireActiveRider } from "@/lib/delivery/rider-authz";
import { User } from "@/models/user.model";
import { RiderPayout, type IRiderPayout } from "@/models/rider-payout.model";
import { riderAuditContext } from "@/lib/delivery/consignment";

const reasons = { values: PAYOUT_REASONS };

async function requireOwnPayout(id: string, riderId: string): Promise<IRiderPayout> {
  await connectDB();
  const payout = await RiderPayout.findOne({ _id: id, riderId }).lean<IRiderPayout | null>();
  if (!payout) throw new NotFoundError("Payout");
  return payout;
}

export const riderPayoutListRoute = defineRoute({
  id: "payouts.list",
  method: "GET",
  path: "/payouts",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:payouts:list", preset: "lenient" },
  demo: "default",
  input: PayoutListQuery,
  output: PayoutList,
  handler: async ({ session, input }) => {
    const rider = await requireActiveRider(session);
    await connectDB();
    const limit = input.limit || 20;
    const query: Record<string, unknown> = { riderId: rider.userId };
    if (input.status) query.status = input.status;
    if (input.cursor) Object.assign(query, afterTimeCursor(input.cursor));
    const rows = await RiderPayout.find(query)
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .lean<IRiderPayout[]>();
    const page = rows.slice(0, limit);
    return {
      items: page.map(riderPayoutView),
      nextCursor: rows.length > limit ? encodeTimeCursor(page[page.length - 1]) : null,
    };
  },
});

export const riderPayoutDetailRoute = defineRoute({
  id: "payouts.detail",
  method: "GET",
  path: "/payouts/{id}",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:payouts:detail", preset: "lenient" },
  demo: "default",
  output: Payout,
  handler: async ({ session, params }) => {
    const rider = await requireActiveRider(session);
    return riderPayoutView(await requireOwnPayout(params.id, rider.userId));
  },
});

export const riderPayoutRequestRoute = defineRoute({
  id: "payouts.request",
  method: "POST",
  path: "/payouts",
  auth: "user",
  cache: { kind: "private" },
  status: 201,
  rateLimit: { bucket: "rider:payouts:request", preset: "moderate" },
  demo: "default",
  idempotency: "required",
  reasons,
  input: RequestPayoutRequest,
  output: Payout,
  handler: async ({ session, input }) => {
    const rider = await requireActiveRider(session);
    const user = await User.findById(rider.userId).select("name").lean<{ name?: string } | null>();
    const payout = await requestPayout({
      riderId: rider.userId,
      riderName: user?.name,
      amount: input.amount,
      note: input.note,
    });
    return riderPayoutView(payout);
  },
});

export const riderPayoutCancelRoute = defineRoute({
  id: "payouts.cancel",
  method: "DELETE",
  path: "/payouts/{id}",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:payouts:cancel", preset: "moderate" },
  demo: "default",
  // A retry after the cancel went through gets that answer, not "already cancelled".
  idempotency: "required",
  reasons,
  output: Payout,
  handler: async ({ session, params }) => {
    const rider = await requireActiveRider(session);
    const payout = await cancelPayout({
      payoutId: params.id,
      by: rider.userId,
      asRider: rider.userId,
      audit: riderAuditContext(rider.userId, `/payouts/${params.id}`),
    });
    return riderPayoutView(payout);
  },
});

