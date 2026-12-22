import type { RouteEntry } from "@/lib/api-core/registry";
import { claimReferRoute } from "./claim";
import { myReferRoute } from "./me";

/** Refer & Earn: the shopper's own code and friends, and claiming one. */
export const referRoutes: readonly RouteEntry[] = [myReferRoute, claimReferRoute];
