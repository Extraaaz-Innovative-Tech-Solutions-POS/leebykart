import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { requireActive, requireMemberRole } from "@/lib/extraaaz/access";
import { createOrganisation, ensurePlatformRoot, listOrganisations } from "@/lib/extraaaz/organisations";
import { networkRoute, searchParam } from "@/lib/extraaaz/route";

const CreateSchema = z.object({
  kind: z.enum(["franchise", "distributor"]),
  name: z.string().trim().min(2).max(120),
  parentId: z.string().optional(),
  ownerEmail: z.string().trim().toLowerCase().email(),
  territory: z
    .object({
      states: z.array(z.string().trim().min(1)).max(40).optional(),
      pincodePrefixes: z.array(z.string().regex(/^\d{2,6}$/)).max(500).optional(),
    })
    .optional(),
  commissionPlanId: z.string().optional(),
});

export const GET = networkRoute("organisations:list", async ({ request, viewer }) => {
  const kind = searchParam(request, "kind");
  if (kind === "platform" && viewer.scope.level === "platform") {
    const root = await ensurePlatformRoot();
    return successResponse({ organisations: [{ _id: String(root._id), name: root.name, kind: root.kind }], scope: viewer.scope });
  }
  const organisations = await listOrganisations(viewer, {
    kind: kind === "franchise" || kind === "distributor" ? kind : undefined,
    status: searchParam(request, "status"),
    search: searchParam(request, "search"),
    parentId: searchParam(request, "parentId"),
  });
  return successResponse({ organisations, scope: viewer.scope });
});

export const POST = networkRoute(
  "organisations:create",
  async ({ request, viewer, audit }) => {
    requireActive(viewer);
    requireMemberRole(viewer, ["owner"]);
    const body = await validateBody(request, CreateSchema);
    const result = await createOrganisation(viewer, body, audit());
    return successResponse(result, "Organisation created and invitation sent", 201);
  },
  { preset: "strict" },
);
