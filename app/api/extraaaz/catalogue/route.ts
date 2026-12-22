import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { catalogueCandidates, listCatalogue, upsertCatalogueItem } from "@/lib/extraaaz/catalogue";
import { networkRoute, searchParam } from "@/lib/extraaaz/route";

const ItemSchema = z.object({
  productId: z.string().min(1),
  basePricePaise: z.number().int().nonnegative().optional(),
  gstRateBp: z.number().int().min(0).max(2800).optional(),
  hsn: z.string().trim().max(12).optional(),
  ceilingPaise: z.number().int().positive().nullable().optional(),
  weightGrams: z.number().int().positive().max(100_000).optional(),
  visibility: z
    .object({ mode: z.enum(["all", "only", "except"]), organisationIds: z.array(z.string()).max(500) })
    .optional(),
  active: z.boolean().optional(),
});

export const GET = networkRoute("catalogue:read", async ({ request, viewer }) => {
  if (searchParam(request, "candidates")) {
    return successResponse({ candidates: await catalogueCandidates(viewer, searchParam(request, "supplier")) });
  }
  const items = await listCatalogue(viewer, { search: searchParam(request, "search"), categoryId: searchParam(request, "category") });
  return successResponse({ items });
});

export const POST = networkRoute("catalogue:write", async ({ request, viewer, audit }) => {
  const body = await validateBody(request, ItemSchema);
  const item = await upsertCatalogueItem(viewer, body, audit());
  return successResponse({ item }, "Catalogue terms saved");
});
