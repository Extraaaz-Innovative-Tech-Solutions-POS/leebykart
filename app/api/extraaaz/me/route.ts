import { withApi } from "@/lib/api/handler";
import { AuthorizationError } from "@/lib/api/errors";
import { successResponse } from "@/lib/api/response";
import { resolveNetworkViewer } from "@/lib/extraaaz/access";
import { brandForOrganisation, organisationForHost } from "@/lib/extraaaz/branding";
import { NetworkOrganisation } from "@/models/network/organisation.model";
import { Vendor } from "@/models/vendor.model";

/** Who the caller is in the network, every organisation they belong to, and the brand they see. */
export const GET = withApi(
  { auth: "user", rateLimit: { action: "extraaaz:me", preset: "lenient" } },
  async ({ request, session }) => {
    try {
      const viewer = await resolveNetworkViewer(session, request);
      const memberships = await NetworkOrganisation.find({ "members.userId": session.user.id })
        .select("_id name kind status")
        .lean();
      const hostOrg =
        viewer.scope.level === "platform"
          ? await organisationForHost(request.headers.get("x-forwarded-host") ?? request.headers.get("host"))
          : null;
      const brandOrgId =
        viewer.scope.level === "organisation"
          ? viewer.scope.organisationId
          : viewer.scope.level === "vendor"
            ? viewer.scope.organisationId
            : hostOrg
              ? String(hostOrg._id)
              : null;
      const vendor =
        viewer.scope.level === "vendor"
          ? await Vendor.findById(viewer.scope.vendorId).select("storeName logo").lean<{ storeName?: string; logo?: string }>()
          : null;
      return successResponse({
        member: true,
        scope: viewer.scope,
        vendor: vendor ? { storeName: vendor.storeName ?? "", logo: vendor.logo ?? null } : null,
        userName: session.user.name ?? null,
        memberRole: viewer.memberRole ?? null,
        organisation: viewer.organisation
          ? {
              _id: String(viewer.organisation._id),
              name: viewer.organisation.name,
              kind: viewer.organisation.kind,
              status: viewer.organisation.status,
              kycDecision: viewer.organisation.kyc?.decision ?? null,
              kycSubmittedAt: viewer.organisation.kyc?.submittedAt ?? null,
            }
          : null,
        memberships,
        brand: await brandForOrganisation(brandOrgId),
      });
    } catch (error) {
      if (error instanceof AuthorizationError) {
        const hostOrg = await organisationForHost(request.headers.get("x-forwarded-host") ?? request.headers.get("host"));
        return successResponse({ member: false, brand: await brandForOrganisation(hostOrg ? String(hostOrg._id) : null) });
      }
      throw error;
    }
  },
);
