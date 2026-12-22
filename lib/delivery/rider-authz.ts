import { AuthorizationError } from "@/lib/api/errors";
import { USER_ROLES } from "@/config/app.config";
import type { AccessReason } from "@/contracts/mobile/rider/v1/common";
import { connectDB } from "@/lib/db";
import { RiderProfile } from "@/models/rider-profile.model";

/**
 * "Deliver orders" needs no grantable permission (module spec §2: "A rider
 * always sees their own wallet; that needs no extra permission") — it is
 * simply being an active rider. Every Rider API handler starts here instead
 * of a `STAFF_PERMISSIONS` check, the same way `getActiveStaffAccess`
 * (lib/access/staff-authz.ts) is every staff route's starting point.
 *
 * Account status (banned/inactive) is already refused at the session layer
 * for every role (lib/auth/auth.ts); this only re-checks what only the
 * rider's OWN profile can say — `isActive`, "access switched off" — the same
 * second signal `StaffProfile.isActive` is for staff.
 */
/**
 * A refusal that says why (`ACCESS_REASONS`, sent as the 403's `reason`): an
 * applicant, a rider whose access is off, or someone else.
 */
export function riderRefusal(reason: AccessReason, message: string): AuthorizationError {
  const error = new AuthorizationError(message);
  error.details = { reason };
  return error;
}

const NOT_A_RIDER_MESSAGE = "This account is not a rider.";
const ACCESS_OFF_MESSAGE = "Your rider access is switched off. Contact the store.";
const APPLICANT_MESSAGE = "This is a rider's. Your application is under Become a rider.";

/** The refusal for an account that is not a rider: an applicant is told so. */
export function notARider(role: string): AuthorizationError {
  return role === USER_ROLES.CUSTOMER
    ? riderRefusal("APPLICANT", APPLICANT_MESSAGE)
    : riderRefusal("NOT_A_RIDER", NOT_A_RIDER_MESSAGE);
}

export interface ActiveRider {
  userId: string;
  profileId: string;
  maxActiveJobs?: number;
  onDuty: boolean;
  locationIds: string[];
  zoneIds: string[];
  /** A document needed for work has expired: no going on duty, no new jobs. */
  documentsPaused: boolean;
  cashLimit: number | null;
  payPlanId: string | null;
}

export async function requireActiveRider(session: {
  user: { id: string; role: string };
}): Promise<ActiveRider> {
  if (session.user.role !== USER_ROLES.RIDER) throw notARider(session.user.role);
  await connectDB();
  const profile = await RiderProfile.findOne({ userId: session.user.id, isActive: true })
    .select("maxActiveJobs onDuty locationIds zoneIds documentsPausedAt cashLimit payPlanId")
    .lean();
  if (!profile) throw riderRefusal("ACCESS_OFF", ACCESS_OFF_MESSAGE);
  return {
    userId: session.user.id,
    profileId: String(profile._id),
    maxActiveJobs: profile.maxActiveJobs,
    onDuty: Boolean(profile.onDuty),
    locationIds: profile.locationIds ?? [],
    zoneIds: profile.zoneIds ?? [],
    documentsPaused: Boolean(profile.documentsPausedAt),
    cashLimit: profile.cashLimit ?? null,
    payPlanId: profile.payPlanId ?? null,
  };
}
