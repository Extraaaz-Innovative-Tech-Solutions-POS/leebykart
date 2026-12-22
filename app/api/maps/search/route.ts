import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { localeOrDefault } from "@/lib/delivery/onboarding-notify";
import { searchForCheckout } from "@/lib/maps/endpoints";

const Query = z.object({
  q: z.string().trim().min(3).max(200),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  country: z.string().length(2).optional(),
  locale: z.string().max(12).optional(),
});

/**
 * GET /api/maps/search?q=&lat=&lng=&country=&locale= — the checkout's address
 * search (module spec §11, §19), on the store's map provider. Open to guests,
 * limited by address, and answers only while the store asks for pins.
 */
export const GET = withApi(
  { rateLimit: { action: "maps:search", preset: "lenient" } },
  async ({ request }) => {
    const query = Query.parse(Object.fromEntries(request.nextUrl.searchParams));
    const items = await searchForCheckout({
      query: query.q,
      country: query.country,
      locale: await localeOrDefault(query.locale),
      ...(query.lat !== undefined && query.lng !== undefined ? { near: { lat: query.lat, lng: query.lng } } : {}),
    });
    return successResponse({ items });
  },
);
