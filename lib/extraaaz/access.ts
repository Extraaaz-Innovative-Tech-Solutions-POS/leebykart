import "server-only";

import type { NextRequest } from "next/server";
import { isAdmin } from "@/lib/access/rbac";
import { AuthorizationError } from "@/lib/api/errors";
import type { ApiSession } from "@/lib/api/handler";
import { Vendor } from "@/models/vendor.model";
import {
  NetworkOrganisation,
  type MemberRole,
  type OrganisationRecord,
} from "@/models/network/organisation.model";
import type { NetworkScope } from "@/lib/extraaaz/tree";
import type { NetworkVendorKind, OrganisationKind } from "@/lib/extraaaz/policy";

export const NETWORK_ORG_HEADER = "x-network-organisation";

export interface NetworkViewer {
  userId: string;
  scope: NetworkScope;
  organisation?: OrganisationRecord;
  memberRole?: MemberRole;
  vendorId?: string;
}

/**
 * Who is asking, as the network sees them.
 *
 * An admin is the platform owner and sees the whole tree. A member of a
 * franchise or distributor sees that organisation and everything under it. A
 * seller or supplier vendor sees only their own records. Anyone else is
 * refused rather than handed an empty scope, so a missing membership can never
 * read as "sees nothing, therefore allowed".
 */
export async function resolveNetworkViewer(
  session: ApiSession,
  request?: NextRequest,
): Promise<NetworkViewer> {
  const userId = session.user.id;
  if (isAdmin(session.user as { role?: string })) {
    return { userId, scope: { level: "platform" } };
  }

  const wanted = request?.headers.get(NETWORK_ORG_HEADER) || undefined;
  const memberships = await NetworkOrganisation.find({
    "members.userId": userId,
    status: { $in: ["active", "pending_kyc", "suspended"] },
  })
    .sort({ createdAt: 1 })
    .lean<OrganisationRecord[]>();
  const organisation = wanted
    ? memberships.find((org) => String(org._id) === wanted)
    : memberships[0];
  if (wanted && !organisation) throw new AuthorizationError("You are not a member of that organisation");
  if (organisation) {
    const member = organisation.members.find((m) => String(m.userId) === userId);
    return {
      userId,
      organisation,
      memberRole: (member?.role as MemberRole) ?? "staff",
      scope: {
        level: "organisation",
        organisationId: String(organisation._id),
        kind: organisation.kind as OrganisationKind,
      },
    };
  }

  const vendor = await Vendor.findOne({ userId, "network.kind": { $exists: true } })
    .select("_id network")
    .lean<{ _id: unknown; network?: { kind?: NetworkVendorKind; organisationId?: unknown } }>();
  if (vendor?.network?.kind) {
    return {
      userId,
      vendorId: String(vendor._id),
      scope: {
        level: "vendor",
        vendorId: String(vendor._id),
        vendorKind: vendor.network.kind,
        organisationId: vendor.network.organisationId ? String(vendor.network.organisationId) : null,
      },
    };
  }

  throw new AuthorizationError("This account is not part of the Lee by Kart network");
}

/** Refuse unless the viewer's member role is one of `roles`. Platform and vendors pass. */
export function requireMemberRole(viewer: NetworkViewer, roles: readonly MemberRole[]) {
  if (viewer.scope.level !== "organisation") return;
  if (!viewer.memberRole || !roles.includes(viewer.memberRole)) {
    throw new AuthorizationError(`This needs the ${roles.join(" or ")} role in your organisation`);
  }
}

/** Refuse writes from a suspended organisation (FR-5). */
export function requireActive(viewer: NetworkViewer) {
  if (viewer.organisation && viewer.organisation.status === "suspended") {
    throw new AuthorizationError("This organisation is suspended");
  }
}
