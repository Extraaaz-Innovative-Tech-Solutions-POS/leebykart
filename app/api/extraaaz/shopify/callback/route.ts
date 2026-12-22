import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { appUrl } from "@/lib/extraaaz/stores/adapter";
import { completeShopifyInstall } from "@/lib/extraaaz/stores/connections";

export const runtime = "nodejs";

/** Shopify's OAuth redirect. The state ties it to the seller who started the install. */
export async function GET(request: NextRequest) {
  await connectDB();
  try {
    const connection = await completeShopifyInstall(request.nextUrl.searchParams);
    return NextResponse.redirect(`${appUrl()}/network?tab=stores&connected=${encodeURIComponent(connection.shopDomain)}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "The install did not finish";
    return NextResponse.redirect(`${appUrl()}/network?tab=stores&error=${encodeURIComponent(message)}`);
  }
}
