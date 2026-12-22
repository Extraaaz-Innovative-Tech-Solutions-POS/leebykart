"use client";

import dynamic from "next/dynamic";

export type { MapBase, MapBounds, MapCanvasProps, MapData, MapFocus, MapHandle, MapSelection } from "./map-types";

/**
 * The admin's one map (delivery v2 plan §5.2): the base from the store's style
 * pair (or a raster link, for Google), the light or dark style following the
 * admin theme, and GeoJSON layers for riders (with heading, live or stale),
 * jobs (coloured by status), branches, zones and routes, grouped into counts
 * above 50 points.
 *
 * Client-only and lazy: the map code and `maplibre-gl` are fetched when a page
 * renders this, so a page without a map pays nothing.
 */
export const MapCanvas = dynamic(() => import("./map-canvas-inner"), {
  ssr: false,
  loading: () => <div aria-busy="true" className="bg-muted h-full min-h-64 w-full animate-pulse rounded-lg" />,
});
