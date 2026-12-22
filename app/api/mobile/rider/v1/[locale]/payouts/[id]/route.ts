import { riderPayoutCancelRoute, riderPayoutDetailRoute } from "@/lib/api-core/rider/payouts";
import { riderPrivateRoute } from "@/lib/api-next/routes";

export const GET = riderPrivateRoute(riderPayoutDetailRoute);
export const DELETE = riderPrivateRoute(riderPayoutCancelRoute);
