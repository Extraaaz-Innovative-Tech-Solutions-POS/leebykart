import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { applySupplierStock, authenticateSupplierKey } from "@/lib/extraaaz/catalogue";

export const runtime = "nodejs";

const StockSchema = z.object({
  items: z
    .array(
      z.object({
        sku: z.string().trim().min(1).max(80),
        stock: z.number().int().min(0).max(10_000_000).optional(),
        locations: z.array(z.object({ locationId: z.string().regex(/^[a-f0-9]{24}$/), quantity: z.number().int().min(0) })).max(50).optional(),
        basePricePaise: z.number().int().positive().optional(),
      }),
    )
    .min(1)
    .max(500),
});

/**
 * A supplier's systems push stock (and optionally base price) by SKU (FR-11).
 * Authenticated by `Authorization: Bearer exz_sup_…`, not a session.
 */
export const POST = withApi(
  { auth: "optional", rateLimit: { action: "extraaaz:supplier-api:stock", preset: "moderate" } },
  async ({ request }) => {
    const supplierVendorId = await authenticateSupplierKey(request.headers.get("authorization"));
    const body = await validateBody(request, StockSchema);
    const results = await applySupplierStock(supplierVendorId, body.items);
    return successResponse({ results });
  },
);
