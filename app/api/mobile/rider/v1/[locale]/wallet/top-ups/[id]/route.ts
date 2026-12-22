import { riderTopUpGetRoute } from "@/lib/api-core/rider/top-ups";
import { riderPrivateRoute } from "@/lib/api-next/routes";

export const GET = riderPrivateRoute(riderTopUpGetRoute);
