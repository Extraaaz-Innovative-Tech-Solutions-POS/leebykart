import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { issueSupplierKey } from "@/lib/extraaaz/catalogue";
import { networkRoute } from "@/lib/extraaaz/route";

const IssueSchema = z.object({ supplierVendorId: z.string().optional() });

/** Issue or rotate a supplier's stock API key. The key is in this response only. */
export const POST = networkRoute(
  "supplier-keys:issue",
  async ({ request, viewer, audit }) => {
    const body = await validateBody(request, IssueSchema);
    const issued = await issueSupplierKey(viewer, audit(), body.supplierVendorId);
    return successResponse(issued, "Copy this key now: it is not shown again");
  },
  { preset: "strict" },
);
