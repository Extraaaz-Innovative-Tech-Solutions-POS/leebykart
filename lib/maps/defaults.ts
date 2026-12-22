/**
 * What the maps use when a store set nothing: OpenStreetMap's own tile service.
 * Kept apart from lib/maps/config.ts (which opens sealed keys on the server) so
 * the admin page can print the same default.
 */
export const DEFAULT_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
