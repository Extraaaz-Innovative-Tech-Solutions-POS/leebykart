import { affiliatePayoutsRoute } from "@/lib/api-core/shop/affiliate/payouts";
import { privateRoute } from "@/lib/api-next/routes";

export const GET = privateRoute(affiliatePayoutsRoute);
