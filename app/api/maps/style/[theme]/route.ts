import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { buildMapStyle } from "@/lib/maps/style/build";
import { getStoreFacts } from "@/lib/storefront/store-facts";
import { OSM_ATTRIBUTION } from "@/lib/maps/config";
import type { MapStyleTheme } from "@/lib/maps/style/palette";

/**
 * GET /api/maps/style/{light|dark}.json — the map base as a MapLibre style
 * (delivery v2 plan §5.1): the store's quiet palette on OpenFreeMap's vector
 * tiles, or on the store's own raster tiles, with the brand colour as the
 * accent only. A store with its own style link is sent there. Public, no key;
 * cached with an ETag so a map revalidates for the price of a 304.
 */
const THEMES: Record<string, MapStyleTheme> = { "light.json": "light", "dark.json": "dark" };

const CACHE_CONTROL = "public, max-age=300, stale-while-revalidate=86400";

export async function GET(request: Request, context: { params: Promise<{ theme: string }> }) {
  const theme = THEMES[(await context.params).theme];
  if (!theme) return NextResponse.json({ error: "Unknown map style." }, { status: 404 });

  const facts = await getStoreFacts();
  const maps = facts.maps;

  if (maps.styleSource === "custom") {
    const target = theme === "dark" ? (maps.styleUrlDark ?? maps.styleUrl) : (maps.styleUrl ?? maps.styleUrlDark);
    if (target) {
      return new NextResponse(null, { status: 307, headers: { Location: target, "Cache-Control": CACHE_CONTROL } });
    }
  }

  const style = buildMapStyle({
    theme,
    source: maps.styleSource === "raster" ? "raster" : "openfreemap",
    rasterTileUrl: maps.tileUrl,
    rasterAttribution: maps.attribution ?? OSM_ATTRIBUTION,
    brand: facts.primaryColor,
  });
  const body = JSON.stringify(style);
  const etag = `"${createHash("sha1").update(body).digest("base64url")}"`;
  const headers = {
    ETag: etag,
    "Cache-Control": CACHE_CONTROL,
    "Access-Control-Allow-Origin": "*",
  };

  if (request.headers.get("if-none-match")?.split(",").some((tag) => tag.trim().replace(/^W\//, "") === etag)) {
    return new NextResponse(null, { status: 304, headers });
  }
  return new NextResponse(body, { status: 200, headers: { ...headers, "Content-Type": "application/json; charset=utf-8" } });
}
