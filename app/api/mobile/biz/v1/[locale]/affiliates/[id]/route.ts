import { affiliateDetailRoute } from "@/lib/api-core/biz/affiliates/detail";
import { bizPrivateRoute } from "@/lib/api-next/routes";

export const GET = bizPrivateRoute(affiliateDetailRoute);
