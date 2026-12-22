import { riderConfigRoute } from "@/lib/api-core/rider/config";
import { riderStaticGet } from "@/lib/api-next/routes";

export const revalidate = 60;
export async function generateStaticParams() {
  return [];
}
export const GET = riderStaticGet(riderConfigRoute);
