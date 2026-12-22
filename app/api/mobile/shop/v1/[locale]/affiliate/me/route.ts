import { affiliateMeRoute } from "@/lib/api-core/shop/affiliate/me";
import { privateRoute } from "@/lib/api-next/routes";

export const GET = privateRoute(affiliateMeRoute);
