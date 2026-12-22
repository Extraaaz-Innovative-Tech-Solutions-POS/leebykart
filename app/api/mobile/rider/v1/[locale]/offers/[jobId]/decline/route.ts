import { riderOfferDeclineRoute } from "@/lib/api-core/rider/offers";
import { riderPrivateRoute } from "@/lib/api-next/routes";

export const POST = riderPrivateRoute(riderOfferDeclineRoute);
