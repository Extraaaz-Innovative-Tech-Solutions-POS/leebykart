import "server-only";
import { headers } from "next/headers";
import { auth } from "@/lib/auth/auth";
import { getAdminTeamAccess } from "@/lib/access/admin-page-guard";
import { teamHasAny, type TeamAccess } from "@/lib/access/team-permissions";
import { ADMIN_AREA_PERMISSIONS as A } from "@/config/team-permissions.config";

/**
 * View vs manage for the Affiliates area's admin screens. The layout already
 * enforces view access (`requireAdminArea`); this only decides whether the
 * row menu, the decision dialogs and the settings save button show at all.
 */
export function canManageAffiliates(access: TeamAccess): boolean {
  return teamHasAny(access, [A.MANAGE_AFFILIATES]);
}

export function canManageAffiliatePayouts(access: TeamAccess): boolean {
  return teamHasAny(access, [A.MANAGE_PAYOUTS]);
}

export async function resolveAffiliatePayoutsCanManage(): Promise<boolean> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return false;
  return canManageAffiliatePayouts(await getAdminTeamAccess(session.user.id));
}

/** Resolves the signed-in admin's manage access for a server page. `false` when signed out. */
export async function resolveAffiliatesCanManage(): Promise<boolean> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return false;
  const access = await getAdminTeamAccess(session.user.id);
  return canManageAffiliates(access);
}
