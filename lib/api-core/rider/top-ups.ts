import { StartTopUpRequest, TopUp, TopUpStart } from "@/contracts/mobile/rider/v1/wallet";
import { MobileApiError } from "@/lib/api-core/errors";
import { defineRoute } from "@/lib/api-core/registry";
import { requireActiveRider } from "@/lib/delivery/rider-authz";
import { readRiderTopUp, startRiderTopUp } from "@/lib/payments/rider-top-up";
import type { IRiderTopUp } from "@/models/rider-top-up.model";
import { User } from "@/models/user.model";

/**
 * Rider wallet top-ups (Delivery v2, PLAN §6.2 M2a): the rider pays money into
 * their wallet through the store's gateway they choose. The wallet changes only
 * when the payment is captured, by the app's read of the top-up or the
 * gateway's webhook, whichever is first (`lib/payments/rider-top-up.ts`).
 */

function topUpView(topUp: IRiderTopUp) {
  return {
    id: String(topUp._id),
    amount: topUp.amount,
    currency: topUp.currency,
    status: topUp.status,
    createdAt: new Date(topUp.createdAt).toISOString(),
    ...(topUp.paidAt ? { paidAt: new Date(topUp.paidAt).toISOString() } : {}),
  };
}

export const riderTopUpStartRoute = defineRoute({
  id: "wallet.topups.start",
  method: "POST",
  path: "/wallet/top-ups",
  auth: "user",
  cache: { kind: "private" },
  status: 201,
  rateLimit: { bucket: "rider:wallet:top-ups:start", preset: "moderate" },
  demo: "default",
  idempotency: "required",
  input: StartTopUpRequest,
  output: TopUpStart,
  handler: async ({ session, input, client }) => {
    const rider = await requireActiveRider(session);
    const user = await User.findById(rider.userId)
      .select("email name phone")
      .lean<{ email?: string; name?: string; phone?: string } | null>();
    return startRiderTopUp({
      riderId: rider.userId,
      payer: { email: user?.email, name: user?.name, phone: input.phone ?? user?.phone },
      amount: input.amount,
      gateway: input.gateway,
      key: client.idempotencyKey ?? crypto.randomUUID(),
    });
  },
});

export const riderTopUpGetRoute = defineRoute({
  id: "wallet.topups.get",
  method: "GET",
  path: "/wallet/top-ups/{id}",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:wallet:top-ups:get", preset: "lenient" },
  demo: "default",
  output: TopUp,
  handler: async ({ session, params }) => {
    const rider = await requireActiveRider(session);
    const topUp = await readRiderTopUp({ id: params.id, riderId: rider.userId });
    if (!topUp) throw new MobileApiError(404, "NOT_FOUND", "There is no such top-up.");
    return topUpView(topUp);
  },
});
