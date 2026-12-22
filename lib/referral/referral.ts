import "server-only";
import { Types } from "mongoose";
import { Coupon, CustomerProfile, Referral, REFERRAL_STATUS, TrackingCode, User, getSettings } from "@/models";
import type { ITrackingCode } from "@/models/tracking-code.model";
import { normalizeGuestEmail } from "@/lib/customers/customer";
import { createFriendCoupon } from "@/lib/referral/coupon";
import { isNewCustomer } from "@/lib/referral/identity";
import { getReferralSettings } from "@/lib/referral/settings";
import type { IReferral } from "@/models/referral.model";
import { isReferralCodeOpen } from "@/lib/referral/code";
import { referralIdentityId } from "@/lib/referral/identity-id";
import { ConflictError } from "@/lib/api/errors";

/** Why `/api/referral/claim` created nothing, as a stable word. */
export type ReferralClaimOutcome =
  | "claimed"
  | "already_referred"
  | "self"
  | "not_new_customer"
  | "disabled"
  | "invalid_code"
  | "no_cookie";

export interface ReferralClaimResult {
  outcome: ReferralClaimOutcome;
  referralId?: string;
  couponCode?: string;
}

/**
 * The first word of a full name — "Shawn" from "Shawn Ahmed". Empty when
 * there is none to take; callers show their own translated fallback then
 * ("A friend"), rather than this server-only module choosing English for
 * every locale.
 */
export function firstNameOf(name: string | null | undefined): string {
  return name?.trim().split(/\s+/)[0] || "";
}

/**
 * The friend's first name or a masked email, for a friends list that must
 * never print the one thing the store never sends anyone itself: a friend's
 * full address. "j•••n@gmail.com" style — the first and last character of
 * the local part survive, everything between them does not.
 */
export function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return "•••";
  if (local.length <= 2) return `${local[0]}•••@${domain}`;
  return `${local[0]}${"•".repeat(Math.min(3, local.length - 2))}${local[local.length - 1]}@${domain}`;
}

/**
 * Bind: a signed-in shopper's own `POST /api/referral/claim`, right after
 * sign-up or sign-in, with the HttpOnly `storify_aff` cookie already
 * resolved by the caller into a referral `TrackingCode`.
 *
 * The new-customer check is `isNewCustomer` (P2-2): no earlier paid or
 * delivered order under this account, its normalized email (registered or
 * guest) or its normalized phone — P2-1's original placeholder here was a
 * bare `hasEarlierPaidOrder` call, which `lib/catalog/coupons.ts` keeps for
 * its own, intentionally simpler "new customers only" coupon rule. Idempotent:
 * a user who calls this twice (sign-up, then sign-in again later with the
 * same or a stale cookie) gets back the referral they already have rather
 * than a second row or an error — "a person is referred once" is enforced
 * here and by the model's own unique index either way.
 */
export async function claimReferral(params: {
  userId: string;
  userEmail: string | null | undefined;
  trackingCode: Pick<ITrackingCode, "_id" | "ownerUserId" | "code">;
  now?: Date;
}): Promise<ReferralClaimResult> {
  return claimReferralAttempt(params, 0);
}

async function claimReferralAttempt(params: Parameters<typeof claimReferral>[0], attempt: number): Promise<ReferralClaimResult> {
  const now = params.now ?? new Date();
  const userId = new Types.ObjectId(params.userId);

  if (String(params.trackingCode.ownerUserId) === String(userId)) {
    return { outcome: "self" };
  }

  // Already referred — by account, or (a guest order placed first, under
  // this same email, before this account existed) by email.
  const guestEmail = normalizeGuestEmail(params.userEmail ?? null);
  const existing = await Referral.findOne({
    $or: [
      { refereeUserId: userId },
      ...(guestEmail ? [{ refereeEmailNorm: guestEmail, refereeUserId: { $exists: false } }] : []),
    ],
  });
  if (existing) {
    if (!existing.refereeUserId) {
      existing.refereeUserId = userId;
      await existing.save();
    }
    let coupon = existing.couponId
      ? await Coupon.findById(existing.couponId).select("code").lean()
      : null;
    // A previous attempt may have saved the referral but failed to create/link its coupon.
    if (!coupon && existing.status === REFERRAL_STATUS.SIGNED_UP) {
      const [settings, storeSettings] = await Promise.all([getReferralSettings(), getSettings()]);
      if (settings.enabled) {
        coupon = await createFriendCoupon({
          referralId: existing._id, userId, settings,
          currency: storeSettings.general?.defaultCurrency || "USD",
          createdBy: "system:referral-claim", now,
        });
        existing.couponId = (coupon as { _id: Types.ObjectId })._id;
        await existing.save();
        await import("@/lib/referral/referral-notify")
          .then(({ notifyFriendCoupon }) => notifyFriendCoupon({ userId, couponCode: coupon!.code, percent: settings.friendDiscount.percent }))
          .catch((error) => console.error("Failed to email a recovered referral coupon:", error));
      }
    }
    return {
      outcome: "already_referred",
      referralId: String(existing._id),
      couponCode: coupon?.code,
    };
  }

  const user = await User.findById(userId).select("phone").lean<{ phone?: string } | null>();
  if (!(await isNewCustomer({ userId: params.userId, email: guestEmail, phone: user?.phone }))) {
    return { outcome: "not_new_customer" };
  }

  const settings = await getReferralSettings();
  if (!settings.enabled) return { outcome: "disabled" };
  if (!(await isReferralCodeOpen(params.trackingCode.ownerUserId))) return { outcome: "disabled" };

  const storeSettings = await getSettings();
  const currency = storeSettings.general?.defaultCurrency || "USD";

  let referral: IReferral;
  try {
    referral = await Referral.create({
      ...(guestEmail ? { _id: referralIdentityId(guestEmail) } : {}),
      referrerUserId: params.trackingCode.ownerUserId,
      trackingCodeId: params.trackingCode._id,
      refereeUserId: userId,
      refereeEmailNorm: guestEmail || undefined,
      status: REFERRAL_STATUS.SIGNED_UP,
    });
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    if (guestEmail) {
      const owner = await Referral.findById(referralIdentityId(guestEmail)).select("refereeUserId").lean();
      if (owner?.refereeUserId && String(owner.refereeUserId) !== String(userId)) {
        // An email reused by another account must not reveal that account's coupon.
        return { outcome: "already_referred" };
      }
    }
    // Re-read and repair the winning claim rather than fail a concurrent sign-in.
    if (attempt >= 2) throw new ConflictError("This referral is being claimed. Please try again.");
    return claimReferralAttempt(params, attempt + 1);
  }

  const coupon = await createFriendCoupon({
    referralId: referral._id,
    userId,
    settings,
    currency,
    createdBy: "system:referral-claim",
    now,
  });
  referral.couponId = coupon._id;
  await referral.save();

  await CustomerProfile.updateOne(
    { userId },
    {
      $set: {
        referredBy: params.trackingCode.ownerUserId,
        referredAt: now,
        referralTrackingCodeId: params.trackingCode._id,
      },
    },
  );

  // Dynamic import, not a static top-of-file one — this file is reached by
  // a pre-existing test suite that mocks only a narrow slice of
  // `@/lib/referral/settings`/`@/models`, and a static import of the
  // notification module pulls `lib/notifications/push-notifications.ts` (and
  // through it `models/settings.model.ts` for real) into that same blast
  // radius, which is why it is imported here, not at the top.
  await import("@/lib/referral/referral-notify")
    .then(({ notifyFriendCoupon }) =>
      notifyFriendCoupon({ userId, couponCode: coupon.code, percent: settings.friendDiscount.percent }),
    )
    .catch((error) => console.error("Failed to email a friend their referral coupon:", error));

  return { outcome: "claimed", referralId: String(referral._id), couponCode: coupon.code };
}

/**
 * A guest's first order under a referral attribution: tracked by email now,
 * bound to an account later by `bindGuestReferralToUser` (called from
 * `claimGuestCustomerData`). Idempotent — a second guest order under the
 * same email and the same referrer touches nothing new.
 *
 * Scope decision, said here rather than only in this session's notes: this
 * is wired into the one shared order-creation helper guest checkout mostly
 * uses (`lib/checkout/checkout-order-document.ts`'s `createOrder`) — not
 * into every payment-method call site the way P0-2 wired `Order.attribution`
 * itself. A guest's card or mobile-money order does not create this stub
 * today; P2-3's own fallback ("Referral না থাকলে... এখনই তৈরি", in its
 * `onOrderPaid` branch) closes that gap for every payment method once it
 * ships, since that hook already fires from every real payment-completion
 * call site.
 */
export async function ensureGuestReferralFromAttribution(params: {
  guestEmail: string;
  trackingCodeId: Types.ObjectId;
  ownerUserId: Types.ObjectId;
  now?: Date;
}): Promise<void> {
  const guestEmail = normalizeGuestEmail(params.guestEmail);
  if (!guestEmail) return;

  const settings = await getReferralSettings();
  if (!settings.enabled) return;
  if (await Referral.exists({ refereeEmailNorm: guestEmail })) return;
  if (!(await isReferralCodeOpen(params.ownerUserId))) return;

  // A signed-up account under this email already owns the referral — a
  // guest checkout under an email that happens to belong to a referred
  // account (a second browser, a different device) must not spawn a
  // second, email-only row the real one would collide with.
  const ownerAccount = await User.findOne({ email: guestEmail }).select("_id").lean();
  if (ownerAccount) return;

  // An existing customer checking out as a guest through the link is not a
  // referral: no row, so the referrer's list never shows them. The order
  // being placed is not paid yet, so it does not count against itself.
  if (!(await isNewCustomer({ email: guestEmail }))) return;

  try {
    await Referral.create({
      _id: referralIdentityId(guestEmail),
      referrerUserId: params.ownerUserId,
      trackingCodeId: params.trackingCodeId,
      refereeEmailNorm: guestEmail,
      status: REFERRAL_STATUS.SIGNED_UP,
    });
  } catch (error) {
    // Another order under the same email, in the same race: fine, one row.
    if ((error as { code?: number }).code !== 11000) throw error;
  }
}

/**
 * The other half of `ensureGuestReferralFromAttribution`: once that guest
 * email becomes an account (`claimGuestCustomerData`), bind the row to it —
 * and mint the friend's coupon now, the same as a direct claim, since a
 * guest order creates the tracking row but never the coupon (there is no
 * account yet to restrict it to).
 */
export async function bindGuestReferralToUser(userId: string, email: string): Promise<void> {
  const guestEmail = normalizeGuestEmail(email);
  if (!guestEmail || !Types.ObjectId.isValid(userId)) return;

  const referral = await Referral.findOne({
    refereeEmailNorm: guestEmail,
    refereeUserId: { $exists: false },
  });
  if (!referral) return;

  const userObjectId = new Types.ObjectId(userId);
  referral.refereeUserId = userObjectId;

  if (!referral.couponId) {
    const trackingCode = await TrackingCode.findById(referral.trackingCodeId).lean();
    if (trackingCode) {
      const [settings, storeSettings] = await Promise.all([getReferralSettings(), getSettings()]);
      const coupon = await createFriendCoupon({
        referralId: referral._id,
        userId: userObjectId,
        settings,
        currency: storeSettings.general?.defaultCurrency || "USD",
        createdBy: "system:referral-claim",
      });
      referral.couponId = coupon._id;
      await import("@/lib/referral/referral-notify")
        .then(({ notifyFriendCoupon }) =>
          notifyFriendCoupon({
            userId: userObjectId,
            couponCode: coupon.code,
            percent: settings.friendDiscount.percent,
          }),
        )
        .catch((error) => console.error("Failed to email a friend their referral coupon:", error));
    }
  }

  await referral.save();
  await CustomerProfile.updateOne(
    { userId: userObjectId },
    {
      $set: {
        referredBy: referral.referrerUserId,
        referredAt: new Date(),
        referralTrackingCodeId: referral.trackingCodeId,
      },
    },
  );
}

export interface ReferralFriendRow {
  label: string;
  status: IReferral["status"];
  reward?: { type?: string; amount?: number; currency?: string };
  createdAt: Date;
}

/** `/account/refer`'s friends list: who they referred, and what came of it. */
export async function listReferralFriends(referrerUserId: string): Promise<ReferralFriendRow[]> {
  if (!Types.ObjectId.isValid(referrerUserId)) return [];
  const rows = await Referral.find({ referrerUserId })
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();

  const userIds = rows.map((row) => row.refereeUserId).filter(Boolean) as Types.ObjectId[];
  const users = userIds.length
    ? await User.find({ _id: { $in: userIds } }).select("name email").lean()
    : [];
  const nameById = new Map(users.map((user) => [String(user._id), user.name]));

  return rows.map((row) => {
    const name = row.refereeUserId ? nameById.get(String(row.refereeUserId)) : undefined;
    const label = name || maskEmail(row.refereeEmailNorm || "");
    return {
      label,
      status: row.status,
      reward: row.reward,
      createdAt: row.createdAt,
    };
  });
}
