import { affiliateCommissionsRoute } from "@/lib/api-core/shop/affiliate/commissions";
import { privateRoute } from "@/lib/api-next/routes";

export const GET = privateRoute(affiliateCommissionsRoute);
