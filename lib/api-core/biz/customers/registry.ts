import type { BizRouteEntry } from "@/lib/api-core/registry";
import {
  customerDetailRoute,
  customerListRoute,
  customerNoteCreateRoute,
  customerNotesRoute,
} from "./routes";
import { customerLoyaltyAdjustRoute, customerLoyaltyRoute } from "./loyalty";

/** Customers: the list, one customer, the business's notes (session F3), and a customer's loyalty points. */
export const customersRoutes: readonly BizRouteEntry[] = [
  customerListRoute,
  customerDetailRoute,
  customerNotesRoute,
  customerNoteCreateRoute,
  customerLoyaltyRoute,
  customerLoyaltyAdjustRoute,
];
