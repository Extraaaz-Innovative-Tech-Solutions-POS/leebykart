import { Types } from "mongoose";
import * as z from "zod";
import { connectDB } from "@/lib/db";
import { AuthorizationError } from "@/lib/api/errors";
import { notFoundResponse, successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { withApi } from "@/lib/api/handler";
import { canIssueRefunds } from "@/lib/access/rbac";
import { assertAdminOrStaffPermissions } from "@/lib/access/staff-authz";
import { hasStaffScope, type StaffAccessScope } from "@/lib/access/staff-scope";
import { isProfileInStaffScope } from "@/lib/customers/customer-staff-scope";
import { STAFF_PERMISSIONS } from "@/config/permissions.config";
import { USER_ROLES } from "@/config/app.config";
import { getSettingsLean } from "@/models";
import { createAuditContext } from "@/lib/audit";
import { isLoyaltyOn } from "@/lib/customers/loyalty";
import {
  adjustCustomerLoyalty,
  findLoyaltyProfile,
  readCustomerLoyaltyAdmin,
} from "@/lib/loyalty/customer-loyalty-admin";

/**
 * A customer's loyalty points on their admin page: the balances and the last
 * things that moved them (lib/loyalty/customer-loyalty-admin.ts, shared with
 * the business app). Staff who can see customers can read it; only an admin
 * can change it, the way store credit is given.
 */
export const GET = withApi<{ id: string }>(
  { auth: "user", rateLimit: { action: "admin:customers:loyalty", preset: "lenient" } },
  async ({ params, session }) => {
    let staffScope: StaffAccessScope | undefined;
    if (session.user.role !== USER_ROLES.ADMIN) {
      const access = await assertAdminOrStaffPermissions(
        session as unknown as { user: { id: string; role: string } },
        [STAFF_PERMISSIONS.VIEW_CUSTOMERS],
      );
      staffScope = access.staffScope;
    }
    if (!Types.ObjectId.isValid(params.id)) return notFoundResponse("Customer");

    await connectDB();
    const profile = await findLoyaltyProfile({ profileId: params.id });
    if (!profile) return notFoundResponse("Customer profile");
    if (
      hasStaffScope(staffScope) &&
      !(await isProfileInStaffScope(profile, staffScope))
    ) {
      return notFoundResponse("Customer profile");
    }

    const view = await readCustomerLoyaltyAdmin(params.id, profile);
    return successResponse({
      ...view,
      canAdjust: canIssueRefunds(session.user) && isLoyaltyOn((await getSettingsLean())?.orders),
    });
  },
);

const AdjustLoyaltySchema = z.object({
  /** Signed: positive gives points, negative takes them back. */
  points: z.coerce
    .number()
    .int()
    .min(-10_000_000)
    .max(10_000_000)
    .refine((points) => points !== 0, "Enter a number of points other than 0"),
  /** Why — kept on the ledger row, so the next person reading it knows. */
  reason: z.string().trim().min(3, "Say why the points are being changed").max(500),
  /**
   * Whether the change also moves the points that decide the customer's tier.
   * Not assumed: goodwill points should not promote someone, a correction of
   * points an order should have earned should.
   */
  countsTowardTier: z.boolean().default(false),
  /** One per opening of the dialog, so a double click changes the balance once. */
  requestId: z.string().trim().min(8).max(100),
});

/** Change a customer's available points by hand (`adjustCustomerLoyalty`). */
export const POST = withApi<{ id: string }>(
  { auth: "user", rateLimit: { action: "admin:customers:loyalty:adjust", preset: "moderate" } },
  async ({ request, params, session }) => {
    if (!canIssueRefunds(session.user)) {
      throw new AuthorizationError("Only admins can change a customer's loyalty points");
    }
    const body = await validateBody(request, AdjustLoyaltySchema);
    if (!Types.ObjectId.isValid(params.id)) return notFoundResponse("Customer");

    await connectDB();
    const view = await adjustCustomerLoyalty({
      profileId: params.id,
      points: body.points,
      reason: body.reason,
      countsTowardTier: body.countsTowardTier,
      requestId: body.requestId,
      actorId: session.user.id,
      auditContext: createAuditContext(request, session),
    });
    if (!view) return notFoundResponse("Customer profile");
    return successResponse(view);
  },
);
