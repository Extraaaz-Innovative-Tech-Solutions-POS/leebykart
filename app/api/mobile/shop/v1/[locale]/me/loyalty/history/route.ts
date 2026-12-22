import { myLoyaltyHistoryRoute } from "@/lib/api-core/shop/loyalty/routes";
import { privateRoute } from "@/lib/api-next/routes";

export const GET = privateRoute(myLoyaltyHistoryRoute);
