import type { RouteEntry } from "@/lib/api-core/registry";
import { affiliateApplicationRoute } from "./application";
import { affiliateCommissionsRoute } from "./commissions";
import { affiliateMeRoute } from "./me";
import { affiliatePayoutsRoute } from "./payouts";

/** The affiliate program: the caller's own state, codes, applying, and their own commission/payout history. */
export const affiliateRoutes: readonly RouteEntry[] = [
  affiliateMeRoute,
  affiliateApplicationRoute,
  affiliateCommissionsRoute,
  affiliatePayoutsRoute,
];
