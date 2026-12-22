import { claimReferRoute } from "@/lib/api-core/shop/refer/claim";
import { privateRoute } from "@/lib/api-next/routes";

export const POST = privateRoute(claimReferRoute);
