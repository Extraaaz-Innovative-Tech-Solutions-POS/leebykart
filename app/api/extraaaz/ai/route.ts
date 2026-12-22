import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { allowanceFor, listingCopy, priceSuggestion, rtoAssist, sellerHelp, sourcingRank } from "@/lib/extraaaz/ai-tools";
import { networkRoute } from "@/lib/extraaaz/route";

const BodySchema = z.discriminatedUnion("tool", [
  z.object({ tool: z.literal("price"), catalogueItemId: z.string().min(1), pricePaise: z.number().int().positive().optional(), explain: z.boolean().optional() }),
  z.object({ tool: z.literal("rto"), orderId: z.string().min(1), explain: z.boolean().optional() }),
  z.object({ tool: z.literal("sourcing"), requestId: z.string().min(1) }),
  z.object({ tool: z.literal("help"), question: z.string().trim().min(3).max(1000) }),
  z.object({ tool: z.literal("listing_copy"), catalogueItemId: z.string().min(1) }),
]);

export const GET = networkRoute("ai:read", async ({ viewer }) => successResponse(await allowanceFor(viewer)));

export const POST = networkRoute(
  "ai:use",
  async ({ request, viewer, audit }) => {
    const body = await validateBody(request, BodySchema);
    switch (body.tool) {
      case "price":
        return successResponse(await priceSuggestion(viewer, body));
      case "rto":
        return successResponse(await rtoAssist(viewer, body));
      case "sourcing": {
        const result = await sourcingRank(viewer, body, audit());
        return successResponse(result, result.candidates.length ? `Ranked ${result.candidates.length} supplier(s)` : "No supplier in the catalogue fits yet");
      }
      case "help":
        return successResponse(await sellerHelp(viewer, body));
      case "listing_copy":
        return successResponse(await listingCopy(viewer, body));
    }
  },
  { preset: "strict" },
);
