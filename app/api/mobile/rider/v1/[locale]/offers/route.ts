import { riderOfferListRoute } from "@/lib/api-core/rider/offers";
import { riderPrivateRoute } from "@/lib/api-next/routes";

export const GET = riderPrivateRoute(riderOfferListRoute);
