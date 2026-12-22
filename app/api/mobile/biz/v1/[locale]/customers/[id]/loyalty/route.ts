import { customerLoyaltyAdjustRoute, customerLoyaltyRoute } from "@/lib/api-core/biz/customers/loyalty";
import { bizPrivateRoute } from "@/lib/api-next/routes";

export const GET = bizPrivateRoute(customerLoyaltyRoute);
export const POST = bizPrivateRoute(customerLoyaltyAdjustRoute);
