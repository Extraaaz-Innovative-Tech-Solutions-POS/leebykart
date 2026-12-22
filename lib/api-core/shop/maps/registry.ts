import type { RouteEntry } from "@/lib/api-core/registry";
import { mapsCoverageRoute, mapsPlaceRoute, mapsReverseRoute, mapsSearchRoute } from "./maps";

/**
 * The address search behind checkout's delivery pin.
 *
 * One module per area in this folder, each exporting its `defineRoute`
 * entries; the route files import their entry from that module, and they are
 * listed here for the registry.
 */
export const mapsRoutes: readonly RouteEntry[] = [
  mapsSearchRoute,
  mapsPlaceRoute,
  mapsReverseRoute,
  mapsCoverageRoute,
];
