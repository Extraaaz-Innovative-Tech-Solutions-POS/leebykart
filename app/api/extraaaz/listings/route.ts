import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { listListings, saveListing } from "@/lib/extraaaz/catalogue";
import { networkRoute } from "@/lib/extraaaz/route";
import { Product } from "@/models/product.model";

const ListingSchema = z.object({
  catalogueItemId: z.string().min(1),
  pricePaise: z.number().int().positive(),
  title: z.string().trim().max(200).optional(),
  description: z.string().trim().max(20_000).optional(),
  storefront: z.boolean().optional(),
  publish: z.boolean().optional(),
});

export const GET = networkRoute("listings:read", async ({ viewer }) => {
  return successResponse({ listings: await listListings(viewer) });
});

export const POST = networkRoute("listings:write", async ({ request, viewer, audit }) => {
  const body = await validateBody(request, ListingSchema);
  const listing = await saveListing(viewer, body, audit());
  const copy = listing?.storefrontProductId
    ? await Product.findById(listing.storefrontProductId).select("slug").lean<{ slug?: string }>()
    : null;
  return successResponse({ listing, storefrontSlug: copy?.slug ?? null }, body.publish ? "Listing published" : "Listing saved");
});
