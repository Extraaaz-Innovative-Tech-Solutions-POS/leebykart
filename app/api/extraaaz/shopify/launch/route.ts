import { NextRequest, NextResponse } from "next/server";
import { appUrl } from "@/lib/extraaaz/stores/adapter";
import { isShopDomain, verifyShopifyQuery } from "@/lib/extraaaz/stores/signatures";

export const runtime = "nodejs";

/**
 * The app URL Shopify opens from the merchant's admin. The merchant signs in
 * to the network portal as the seller, which then starts OAuth for this shop.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const shop = params.get("shop");
  const secret = process.env.SHOPIFY_API_SECRET;
  if (!secret || !isShopDomain(shop) || !verifyShopifyQuery(params, secret)) {
    return NextResponse.json({ error: "Invalid launch" }, { status: 401 });
  }
  return NextResponse.redirect(`${appUrl()}/network?tab=stores&shop=${encodeURIComponent(shop)}`);
}
