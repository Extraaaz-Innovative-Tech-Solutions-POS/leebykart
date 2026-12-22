import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { localeOrDefault } from "@/lib/delivery/onboarding-notify";
import { reverseForCheckout } from "@/lib/maps/endpoints";

const Query = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  locale: z.string().max(12).optional(),
});

/** GET /api/maps/reverse?lat=&lng=&locale= — the address at a point, for a pin the shopper dragged or their current location. */
export const GET = withApi(
  { rateLimit: { action: "maps:reverse", preset: "lenient" } },
  async ({ request }) => {
    const query = Query.parse(Object.fromEntries(request.nextUrl.searchParams));
    const place = await reverseForCheckout({
      point: { lat: query.lat, lng: query.lng },
      locale: await localeOrDefault(query.locale),
    });
    return successResponse({ place: place ?? undefined });
  },
);
