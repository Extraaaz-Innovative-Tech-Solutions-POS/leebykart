import { getMobileRuntimeSettings } from "@/lib/api-next/ports";
import { appleAppSiteAssociation } from "@/lib/settings/mobile-app-links";

/**
 * GET /.well-known/apple-app-site-association: which of the store's links
 * iOS opens in its shopper app and its Rider app (lib/settings/mobile-app-links.ts).
 * JSON with no file extension, as Apple asks; 404 while neither app has its API
 * on and its team and bundle id set (Settings → Mobile app).
 */
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const { mobileApp } = await getMobileRuntimeSettings();
  const body = appleAppSiteAssociation(mobileApp.shop, mobileApp.rider);
  if (!body) return new Response("Not found", { status: 404 });
  return Response.json(body, {
    headers: { "Cache-Control": "public, max-age=300" },
  });
}
