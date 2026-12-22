import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { localeOrDefault } from "@/lib/delivery/onboarding-notify";
import { placeForCheckout } from "@/lib/maps/endpoints";

const Query = z.object({ id: z.string().trim().min(1).max(300), locale: z.string().max(12).optional() });

/** GET /api/maps/place?id=&locale= — the point behind a search result that came without one. */
export const GET = withApi(
  { rateLimit: { action: "maps:place", preset: "lenient" } },
  async ({ request }) => {
    const query = Query.parse(Object.fromEntries(request.nextUrl.searchParams));
    const place = await placeForCheckout({ id: query.id, locale: await localeOrDefault(query.locale) });
    return successResponse({ place: place ?? undefined });
  },
);
