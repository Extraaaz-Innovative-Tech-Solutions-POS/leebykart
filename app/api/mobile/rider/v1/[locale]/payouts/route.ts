import { riderPayoutListRoute, riderPayoutRequestRoute } from "@/lib/api-core/rider/payouts";
import { riderPrivateRoute } from "@/lib/api-next/routes";

export const GET = riderPrivateRoute(riderPayoutListRoute);
export const POST = riderPrivateRoute(riderPayoutRequestRoute);
