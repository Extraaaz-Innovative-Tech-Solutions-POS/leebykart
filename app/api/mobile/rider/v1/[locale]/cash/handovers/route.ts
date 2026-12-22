import { riderCashHandoversRoute } from "@/lib/api-core/rider/cash";
import { riderPrivateRoute } from "@/lib/api-next/routes";

export const GET = riderPrivateRoute(riderCashHandoversRoute);
