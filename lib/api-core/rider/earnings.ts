import { Earnings, EarningsQuery } from "@/contracts/mobile/rider/v1/earnings";
import { defineRoute } from "@/lib/api-core/registry";
import { riderEarnings } from "@/lib/delivery/earnings";
import { requireActiveRider } from "@/lib/delivery/rider-authz";

/** GET /earnings?period=day|week|month: totals by type, deliveries, km and target progress (module spec §19). */
export const riderEarningsRoute = defineRoute({
  id: "earnings.get",
  method: "GET",
  path: "/earnings",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:earnings", preset: "lenient" },
  demo: "default",
  input: EarningsQuery,
  output: Earnings,
  handler: async ({ session, input }) => {
    const rider = await requireActiveRider(session);
    return riderEarnings(rider.userId, input.period);
  },
});
