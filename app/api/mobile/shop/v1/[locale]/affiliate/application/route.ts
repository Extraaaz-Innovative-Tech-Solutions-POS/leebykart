import { affiliateApplicationRoute } from "@/lib/api-core/shop/affiliate/application";
import { privateRoute } from "@/lib/api-next/routes";

export const POST = privateRoute(affiliateApplicationRoute);
