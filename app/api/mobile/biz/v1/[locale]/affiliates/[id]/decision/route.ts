import { affiliateDecideRoute } from "@/lib/api-core/biz/affiliates/decide";
import { bizPrivateRoute } from "@/lib/api-next/routes";

export const POST = bizPrivateRoute(affiliateDecideRoute);
