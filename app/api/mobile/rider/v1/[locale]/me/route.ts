import { riderDeleteAccountRoute, riderMeRoute } from "@/lib/api-core/rider/me";
import { riderPrivateRoute } from "@/lib/api-next/routes";

export const GET = riderPrivateRoute(riderMeRoute);
export const DELETE = riderPrivateRoute(riderDeleteAccountRoute);
