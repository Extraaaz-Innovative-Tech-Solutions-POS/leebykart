import { riderApplicationGetRoute, riderApplicationSaveRoute } from "@/lib/api-core/rider/application";
import { riderPrivateRoute } from "@/lib/api-next/routes";

export const GET = riderPrivateRoute(riderApplicationGetRoute);
export const PUT = riderPrivateRoute(riderApplicationSaveRoute);
