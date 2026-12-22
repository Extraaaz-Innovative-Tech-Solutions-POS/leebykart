import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { getStoreFacts } from "@/lib/storefront/store-facts";

/**
 * GET /api/maps/config — the maps a page draws (module spec §11): the
 * provider the store chose, the tile service or Google's browser key (the only
 * key a page is ever given; it is restricted to the store's own domains at
 * Google), and the rules for the checkout pin and live tracking. No server key,
 * no routing key.
 */
export const GET = withApi(
  { rateLimit: { action: "maps:config", preset: "lenient" } },
  async () => successResponse({ maps: (await getStoreFacts()).maps }),
);
