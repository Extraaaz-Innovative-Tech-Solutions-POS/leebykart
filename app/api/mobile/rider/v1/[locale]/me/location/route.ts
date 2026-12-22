import { riderLocationRoute } from "@/lib/api-core/rider/location";
import { riderPrivateRoute } from "@/lib/api-next/routes";

export const POST = riderPrivateRoute(riderLocationRoute);
