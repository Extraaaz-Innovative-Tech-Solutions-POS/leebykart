import type { RouteEntry } from "@/lib/api-core/registry";
import { myLoyaltyHistoryRoute, myLoyaltyRoute } from "./routes";

/** The shopper's loyalty points: the balance with the store's rules, and its history. */
export const loyaltyRoutes: readonly RouteEntry[] = [myLoyaltyRoute, myLoyaltyHistoryRoute];
