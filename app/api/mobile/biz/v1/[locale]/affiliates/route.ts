import { affiliateListRoute } from "@/lib/api-core/biz/affiliates/list";
import { bizPrivateRoute } from "@/lib/api-next/routes";

export const GET = bizPrivateRoute(affiliateListRoute);
