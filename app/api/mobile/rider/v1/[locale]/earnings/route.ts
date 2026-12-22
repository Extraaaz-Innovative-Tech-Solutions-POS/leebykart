import { riderEarningsRoute } from "@/lib/api-core/rider/earnings";
import { riderPrivateRoute } from "@/lib/api-next/routes";

export const GET = riderPrivateRoute(riderEarningsRoute);
