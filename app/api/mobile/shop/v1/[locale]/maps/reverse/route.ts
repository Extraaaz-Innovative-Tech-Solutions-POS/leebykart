import { mapsReverseRoute } from "@/lib/api-core/shop/maps/maps";
import { privateRoute } from "@/lib/api-next/routes";

export const GET = privateRoute(mapsReverseRoute);
