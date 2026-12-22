import { riderPayoutAccountRoute } from "@/lib/api-core/rider/me";
import { riderPrivateRoute } from "@/lib/api-next/routes";

export const PUT = riderPrivateRoute(riderPayoutAccountRoute);
