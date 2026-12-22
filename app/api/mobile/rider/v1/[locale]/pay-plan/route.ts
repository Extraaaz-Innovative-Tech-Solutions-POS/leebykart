import { riderPayPlanRoute } from "@/lib/api-core/rider/pay-plan";
import { riderPrivateRoute } from "@/lib/api-next/routes";

export const GET = riderPrivateRoute(riderPayPlanRoute);
