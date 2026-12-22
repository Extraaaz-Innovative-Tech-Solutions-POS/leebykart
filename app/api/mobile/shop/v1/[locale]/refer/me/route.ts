import { myReferRoute } from "@/lib/api-core/shop/refer/me";
import { privateRoute } from "@/lib/api-next/routes";

export const GET = privateRoute(myReferRoute);
