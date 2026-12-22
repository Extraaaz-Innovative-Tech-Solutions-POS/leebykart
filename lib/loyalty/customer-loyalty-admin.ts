import "server-only";
import { Types } from "mongoose";
import { CustomerProfile, User, getSettingsLean } from "@/models";
import { LoyaltyLot } from "@/models/loyalty-lot.model";
import { ValidationError } from "@/lib/api/errors";
import { auditUpdate, type AuditContext } from "@/lib/audit";
import { issueLoyaltyPoints } from "@/lib/customers/customer";
import { isLoyaltyOn } from "@/lib/customers/loyalty";
import { loyaltyHistory } from "@/lib/loyalty/history";
import { loyaltyTierRules, tierBonusPercent, tierProgress } from "@/lib/loyalty/tier-rules";

/**
 * A customer's loyalty points as the store's team sees and changes them: the
 * website's Loyalty tab (/api/admin/customers/[id]/loyalty) and the business
 * app's customer screen (GET/POST /customers/{id}/loyalty) both read and
 * write through here, so a change made in either is the same ledger entry.
 */

const HISTORY_LIMIT = 30;

const PROFILE_FIELDS =
  "userId email loyaltyPoints pendingLoyaltyPoints lifetimePoints tierPoints loyaltyDebt loyaltyTier";

interface LoyaltyProfileLike {
  loyaltyPoints?: number | null;
  pendingLoyaltyPoints?: number | null;
  lifetimePoints?: number | null;
  tierPoints?: number | null;
  loyaltyDebt?: number | null;
  loyaltyTier?: string | null;
}

/**
 * What a customer's points stand at. `tierPoints` are the points earned in
 * the tier window, which decide the tier; `lifetime` every point ever earned.
 */
function balancesOf(profile: LoyaltyProfileLike) {
  return {
    available: profile.loyaltyPoints ?? 0,
    pending: profile.pendingLoyaltyPoints ?? 0,
    tierPoints: Math.max(0, profile.tierPoints ?? profile.lifetimePoints ?? 0),
    lifetime: profile.lifetimePoints ?? 0,
    debt: profile.loyaltyDebt ?? 0,
    tier: profile.loyaltyTier ?? "bronze",
  };
}

/** The ladder the customer is on: the next tier, the window and what their tier pays. */
async function tierOf(profile: LoyaltyProfileLike) {
  const rules = loyaltyTierRules((await getSettingsLean())?.orders);
  const progress = tierProgress(profile.tierPoints ?? profile.lifetimePoints ?? 0, rules);
  return {
    next: progress.next,
    windowMonths: rules.windowMonths,
    bonusPercent: tierBonusPercent(progress.tier, rules),
  };
}

/** The lots that end, soonest first: what the customer stands to lose. */
async function endingLots(profileId: string) {
  const lots = await LoyaltyLot.find({
    profileId: new Types.ObjectId(profileId),
    remaining: { $gt: 0 },
    expiresAt: { $gt: new Date() },
  })
    .sort({ expiresAt: 1 })
    .limit(10)
    .select("source points remaining createdAt expiresAt")
    .lean<
      Array<{
        _id: Types.ObjectId;
        source: string;
        points: number;
        remaining: number;
        createdAt: Date;
        expiresAt: Date;
      }>
    >();
  return lots.map((lot) => ({
    id: String(lot._id),
    source: lot.source,
    points: lot.points,
    remaining: lot.remaining,
    grantedAt: lot.createdAt,
    expiresAt: lot.expiresAt,
  }));
}

export type CustomerLoyaltyAdminView = Awaited<ReturnType<typeof viewOf>>;

async function viewOf(profileId: string, profile: LoyaltyProfileLike) {
  return {
    balances: balancesOf(profile),
    tier: await tierOf(profile),
    lots: await endingLots(profileId),
    history: await loyaltyHistory(profileId, { limit: HISTORY_LIMIT, notes: true }),
  };
}

/**
 * A customer profile's points, the next tier, the lots ending and the latest
 * history, from a profile `findLoyaltyProfile` read.
 */
export function readCustomerLoyaltyAdmin(
  profileId: string,
  profile: LoyaltyProfileLike,
): Promise<CustomerLoyaltyAdminView> {
  return viewOf(profileId, profile);
}

/** The profile a customer's points live on, by its id or its account's, with what a staff scope check needs; null for none. */
export function findLoyaltyProfile(by: { profileId: string } | { userId: string }) {
  return "profileId" in by
    ? CustomerProfile.findById(by.profileId).select(PROFILE_FIELDS).lean()
    : CustomerProfile.findOne({ userId: by.userId }).select(PROFILE_FIELDS).lean();
}

/**
 * Change a customer's available points by hand, as a ledger entry with a
 * reason and the person who made it, and log it. `requestId` makes it once:
 * the same one again changes nothing (and logs nothing, as before and after
 * are the same). Taking back more than the customer can spend is refused, and
 * so is any change while the store has loyalty switched off.
 *
 * The customer's Save used to write a whole new balance, which bypassed the
 * ledger, overwrote the points that decide the tier with the balance, and
 * could undo points an order had earned between loading the page and
 * pressing Save. A signed change cannot do any of those.
 */
export async function adjustCustomerLoyalty(params: {
  profileId: string;
  points: number;
  reason: string;
  countsTowardTier: boolean;
  requestId: string;
  actorId: string;
  auditContext: AuditContext;
}): Promise<CustomerLoyaltyAdminView | null> {
  const { profileId, points, reason, countsTowardTier } = params;
  if (!isLoyaltyOn((await getSettingsLean())?.orders)) {
    throw new ValidationError("Loyalty points are switched off for this store");
  }
  const before = await CustomerProfile.findById(profileId).select(PROFILE_FIELDS).lean();
  if (!before) return null;

  const available = before.loyaltyPoints ?? 0;
  if (points < 0 && -points > available) {
    throw new ValidationError(
      `The customer has ${available} available points, so no more than that can be taken back`,
    );
  }

  await issueLoyaltyPoints({
    profileId,
    points,
    kind: "adjustment",
    countsTowardTier,
    idempotencyKey: `adjustment:${profileId}:${params.requestId}`,
    note: reason,
    actorId: params.actorId,
  });

  const after = await CustomerProfile.findById(profileId).select(PROFILE_FIELDS).lean();
  const user = before.userId
    ? await User.findById(before.userId).select("email").lean<{ email?: string } | null>()
    : null;
  const availableAfter = after?.loyaltyPoints ?? available;
  const tierPointsBefore = before.lifetimePoints ?? 0;
  const tierPointsAfter = after?.lifetimePoints ?? tierPointsBefore;
  const changed = availableAfter !== available || tierPointsAfter !== tierPointsBefore;
  await auditUpdate(
    params.auditContext,
    "user",
    String(before.userId || profileId),
    { loyaltyPoints: available, lifetimePoints: tierPointsBefore },
    {
      loyaltyPoints: availableAfter,
      lifetimePoints: tierPointsAfter,
      ...(changed ? { loyaltyAdjustment: { points, reason, countsTowardTier } } : {}),
    },
    user?.email || before.email,
  ).catch((error) => console.error("Failed to audit a loyalty adjustment:", error));

  return viewOf(profileId, after ?? before);
}
