import {
  ACCOUNT_DELETION_REASONS,
  AccountDeleted,
  DeleteAccountRequest,
  DUTY_REASONS,
  PayoutAccount,
  RiderDuty,
  RiderMe,
  SetDutyRequest,
  SetPayoutAccountRequest,
} from "@/contracts/mobile/rider/v1/me";
import { ConflictError } from "@/lib/api/errors";
import { MobileApiError } from "@/lib/api-core/errors";
import { riderAppAuditContext } from "@/lib/api-core/rider/audit-context";
import { verifyOwnPassword } from "@/lib/auth/own-password";
import { isRecentSignIn, RECENT_SIGN_IN_MESSAGE } from "@/lib/auth/recent-sign-in";
import {
  deleteRiderAppAccount,
  findRiderAccountDeletionRefusal,
  riderAppAccountKind,
} from "@/lib/delivery/rider-account-deletion";
import { closeDutySession, openDutySession } from "@/lib/delivery/duty-sessions";
import { currentGuaranteeOfRider } from "@/lib/delivery/guarantees";
import { triggerDispatch } from "@/lib/delivery/dispatch-triggers";
import { notARider } from "@/lib/delivery/rider-authz";
import { riderUploadsAvailable } from "@/lib/delivery/uploads";
import { InventoryLocation } from "@/models/inventory-location.model";
import { defineRoute } from "@/lib/api-core/registry";
import { connectDB } from "@/lib/db";
import { DeliveryJob, OPEN_DELIVERY_JOB_STATUSES } from "@/models/delivery-job.model";
import { RiderProfile } from "@/models/rider-profile.model";
import { DUTY_SESSION_END_REASON } from "@/models/rider-duty-session.model";
import { User } from "@/models/user.model";
import { getSettings } from "@/models/settings.model";
import { requireActiveRider } from "@/lib/delivery/rider-authz";
import { getRiderWallet } from "@/lib/delivery/wallet";
import {
  CARRYING_INTERVAL_SECONDS,
  IDLE_INTERVAL_SECONDS,
  LOCATION_BATCH_MAX,
  clearRiderPresence,
  trackingRuleOf,
} from "@/lib/delivery/tracking";

export const riderMeRoute = defineRoute({
  id: "me.get",
  method: "GET",
  path: "/me",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:me", preset: "lenient" },
  demo: "default",
  output: RiderMe,
  handler: async ({ session }) => {
    const rider = await requireActiveRider(session);
    await connectDB();
    const [user, profile, settings, openJobs, wallet, uploadsAvailable, guarantee] = await Promise.all([
      User.findById(rider.userId).select("name image").lean(),
      RiderProfile.findById(rider.profileId)
        .select("vehicleType numberPlate payoutAccount")
        .lean<{
          vehicleType?: string;
          numberPlate?: string;
          payoutAccount?: { method?: string; accountName?: string; accountNumber?: string };
        } | null>(),
      getSettings(),
      DeliveryJob.countDocuments({ riderId: rider.userId, status: { $in: OPEN_DELIVERY_JOB_STATUSES } }),
      getRiderWallet(rider.userId),
      riderUploadsAvailable(),
      currentGuaranteeOfRider(rider.userId),
    ]);
    const branches = rider.locationIds.length
      ? await InventoryLocation.find({ _id: { $in: rider.locationIds } })
          .select("name geo")
          .lean<Array<{ _id: unknown; name: string; geo?: { coordinates?: number[] } }>>()
      : [];
    const zones = (settings.delivery.zones ?? []).filter((zone) => rider.zoneIds.includes(zone.id));
    return {
      id: rider.userId,
      name: user?.name || "",
      image: user?.image || undefined,
      onDuty: rider.onDuty,
      documentsPaused: rider.documentsPaused,
      vehicleType: profile?.vehicleType,
      numberPlate: profile?.numberPlate,
      ...(profile?.payoutAccount?.method && profile.payoutAccount.accountNumber
        ? {
            payoutAccount: {
              method: profile.payoutAccount.method,
              accountName: profile.payoutAccount.accountName ?? "",
              accountNumber: profile.payoutAccount.accountNumber,
            },
          }
        : {}),
      branches: branches.map((branch) => {
        const [lng, lat] = branch.geo?.coordinates ?? [];
        const point =
          typeof lat === "number" && typeof lng === "number" && Number.isFinite(lat) && Number.isFinite(lng)
            ? { lat, lng }
            : {};
        return { id: String(branch._id), name: branch.name, ...point };
      }),
      zones: zones.map((zone) => ({ id: zone.id, name: zone.name, color: zone.color })),
      delivery: {
        proofPhoto: settings.delivery.proofPhoto ?? "off",
        otpRequiredFor: settings.delivery.otpRequiredFor,
        uploadsAvailable,
        seesCustomerPhone: Boolean(settings.delivery.riderSeesCustomerPhone),
      },
      tracking: {
        enabled: trackingRuleOf(settings) !== "off",
        carryingIntervalSeconds: CARRYING_INTERVAL_SECONDS,
        idleIntervalSeconds: IDLE_INTERVAL_SECONDS,
        maxBatch: LOCATION_BATCH_MAX,
      },
      maxActiveJobs: rider.maxActiveJobs || settings.delivery.maxActiveJobsDefault,
      openJobs,
      currency: wallet.currency || settings.general.defaultCurrency,
      cashLimit: rider.cashLimit ?? settings.delivery.cashLimit,
      cashHeld: wallet.cashHeld,
      earnings: wallet.earnings,
      ...(guarantee ? { guarantee } : {}),
    };
  },
});

export const riderSetDutyRoute = defineRoute({
  id: "me.duty.set",
  method: "PUT",
  path: "/me/duty",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:duty", preset: "moderate" },
  demo: "default",
  idempotency: "required",
  reasons: { values: DUTY_REASONS },
  input: SetDutyRequest,
  output: RiderDuty,
  handler: async ({ session, input }) => {
    const rider = await requireActiveRider(session);
    // An expired document paused them (module spec §3): they may finish the
    // jobs they hold, not start work.
    if (input.onDuty && rider.documentsPaused) {
      throw new ConflictError("A document you need for work has expired. Renew it to go on duty.", {
        reason: "DOCUMENT_EXPIRED",
      });
    }
    await connectDB();
    await RiderProfile.updateOne({ userId: rider.userId }, { $set: { onDuty: input.onDuty } });
    // Sharing ends with the shift: the rider's position is removed (module spec §11).
    if (input.onDuty) {
      await openDutySession(rider.userId);
      triggerDispatch("duty_on");
    } else {
      await closeDutySession(rider.userId, DUTY_SESSION_END_REASON.OFF_DUTY);
      await clearRiderPresence(rider.userId);
    }
    return { onDuty: input.onDuty };
  },
});

/**
 * DELETE /me: a rider, or someone applying to become one, deletes their own
 * account (App Store 5.1.1(v), Google Play). The same proof as the shopper
 * app's: the password, or else a sign-in from the last ten minutes; then the
 * account's own refusals (lib/delivery/rider-account-deletion.ts: a rider with
 * a parcel, cash or money outstanding is asked to settle first); then the
 * delete and its cleanup. A rider whose access was switched off may still
 * delete their account.
 */
export const riderDeleteAccountRoute = defineRoute({
  id: "me.delete",
  method: "DELETE",
  path: "/me",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:delete-account", preset: "strict" },
  demo: "block-mutations",
  idempotency: "required",
  // A DELETE often goes without a body: no body is no password.
  input: DeleteAccountRequest.optional(),
  output: AccountDeleted,
  reasons: { values: ACCOUNT_DELETION_REASONS },
  handler: async ({ input, session, client, requestId, locale }) => {
    const kind = riderAppAccountKind(session.user.role);
    if (!kind) throw notARider(session.user.role);
    const userId = session.user.id;

    if (input?.password) {
      const check = await verifyOwnPassword(userId, input.password);
      if (check === "not_set") {
        throw new MobileApiError(
          400,
          "VALIDATION_ERROR",
          "This account has no password. Sign in again, then delete it within ten minutes.",
          { reason: "PASSWORD_NOT_SET", errors: { password: ["This account has no password."] } },
        );
      }
      if (check === "incorrect") {
        throw new MobileApiError(400, "VALIDATION_ERROR", "The password is incorrect.", {
          reason: "PASSWORD_INCORRECT",
          errors: { password: ["The password is incorrect."] },
        });
      }
    } else if (!isRecentSignIn(session.signedInAt)) {
      throw new MobileApiError(403, "AUTHORIZATION_ERROR", RECENT_SIGN_IN_MESSAGE, {
        reason: "RECENT_SIGN_IN_REQUIRED",
      });
    }

    const refusal = await findRiderAccountDeletionRefusal(userId, kind);
    if (refusal?.reason === "DEMO_MODE") {
      throw new MobileApiError(403, "DEMO_MODE_READ_ONLY", refusal.message);
    }
    if (refusal?.reason === "NOT_ELIGIBLE") {
      throw new MobileApiError(403, "AUTHORIZATION_ERROR", refusal.message, { reason: "NOT_ELIGIBLE" });
    }
    if (refusal) {
      throw new MobileApiError(409, "CONFLICT", refusal.message, {
        reason: refusal.reason,
        ...(refusal.details ? { details: refusal.details } : {}),
      });
    }

    await deleteRiderAppAccount({
      userId,
      auditContext: riderAppAuditContext({ session, client, requestId, locale, method: "DELETE", path: "/me" }),
    });
    return { deleted: true as const };
  },
});

/** PUT /me/payout-account: where the store should send the rider's payouts (module spec §9). */
export const riderPayoutAccountRoute = defineRoute({
  id: "me.payout-account.set",
  method: "PUT",
  path: "/me/payout-account",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:payout-account", preset: "moderate" },
  demo: "default",
  idempotency: "required",
  input: SetPayoutAccountRequest,
  output: PayoutAccount,
  handler: async ({ session, input }) => {
    const rider = await requireActiveRider(session);
    await connectDB();
    await RiderProfile.updateOne({ userId: rider.userId }, { $set: { payoutAccount: input } });
    return input;
  },
});
