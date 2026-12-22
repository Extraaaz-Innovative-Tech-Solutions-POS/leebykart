import { riderJobDetailRoute } from "@/lib/api-core/rider/jobs";
import { riderPrivateRoute } from "@/lib/api-next/routes";

export const GET = riderPrivateRoute(riderJobDetailRoute);
