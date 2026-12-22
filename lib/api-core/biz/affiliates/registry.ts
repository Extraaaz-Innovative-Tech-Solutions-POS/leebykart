import type { BizRouteEntry } from "@/lib/api-core/registry";
import { affiliateDecideRoute } from "./decide";
import { affiliateDetailRoute } from "./detail";
import { affiliateListRoute } from "./list";

/** The store's affiliate program: the list, one affiliate, and the decision. */
export const affiliatesRoutes: readonly BizRouteEntry[] = [
  affiliateListRoute,
  affiliateDetailRoute,
  affiliateDecideRoute,
];
