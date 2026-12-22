import type { TeamAccess } from "@/lib/access/team-permissions";
import { teamApiRequirement } from "@/lib/access/team-route-permissions";
/** UI affordances follow the same route rules enforced by withApi. */
export function adminVendorAccess(access: TeamAccess) {
    const allows = (path: string, method = "GET") => {
        if (access.fullAccess)
            return true;
        const required = teamApiRequirement(path, method);
        return required.kind === "anyOf" && required.permissions.some((permission) => access.permissions.has(permission));
    };
    return {
        readOnly: !allows("/api/admin/vendors/id", "PUT"),
        canViewProducts: allows("/api/admin/products"),
        canViewOrders: allows("/api/admin/orders"),
        canViewActivity: allows("/api/admin/audit-logs"),
        canViewFinance: allows("/api/admin/vendors/id/finance") && allows("/api/admin/payouts"),
        canManageFinance: allows("/api/admin/vendors/id/repayments", "POST"),
        canManageCommission: allows("/api/admin/vendors/id/commission", "POST"),
        canManagePayouts: allows("/api/admin/payouts", "POST"),
    };
}
