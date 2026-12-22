import "server-only";
import { Types } from "mongoose";
import {
  Affiliate,
  AFFILIATE_STATUS,
  TrackingCode,
  TRACKING_CODE_PROGRAM,
  TRACKING_CODE_STATUS,
  User,
} from "@/models";
import { verifyAffiliateCookie } from "@/lib/affiliate/cookie";
import { clickUserAgent, hashClientIp } from "@/lib/affiliate/click-log";
import { getAffiliateSettings } from "@/lib/affiliate/settings";
import { normalizeGuestEmail } from "@/lib/customers/customer";
import type { OrderAttribution } from "@/types";

/**
 * Turns the signed `storify_aff` cookie a checkout carries into the
 * `Order.attribution` snapshot it should be created with.
 *
 * Re-checks everything the click route already checked, because a click and
 * the order it eventually buys can be weeks apart (within the window): the
 * code may have been disabled, the affiliate suspended, or the whole program
 * switched off since. Only the cookie's signature and its own timestamp are
 * taken on trust — never the code's status or the owner's as they stood at
 * click time.
 */

export interface AttributionBuyer {
  /** The signed-in shopper's id, or null/undefined for a guest. */
  userId?: string | null;
  /** The email the checkout is placed under — guest or account. */
  email?: string | null;
}

export interface ResolveCheckoutAttributionInput {
  /** The raw `storify_aff` cookie value, or whatever the request carried. */
  cookie: string | null | undefined;
  buyer: AttributionBuyer;
  now?: Date;
}

/** The cookie branch of attribution: a `/r/CODE` click, nothing else. */
export async function resolveCheckoutAttribution({
  cookie,
  buyer,
  now = new Date(),
}: ResolveCheckoutAttributionInput): Promise<OrderAttribution | null> {
  const signed = verifyAffiliateCookie(cookie);
  if (!signed) return null;

  const affiliateSettings = await getAffiliateSettings();
  // The attribution window (D9) is one value shared by both programs —
  // Settings.referral's own data model has no window of its own.
  const issuedAtMs = signed.issuedAt * 1000;
  const windowMs = affiliateSettings.attributionWindowDays * 24 * 60 * 60 * 1000;
  if (now.getTime() - issuedAtMs > windowMs) return null;

  const trackingCode = await TrackingCode.findById(signed.trackingCodeId).lean();
  if (!trackingCode || trackingCode.status !== TRACKING_CODE_STATUS.ACTIVE) {
    return null;
  }

  const clickId = new Types.ObjectId(signed.clickId);
  const clickedAt = new Date(issuedAtMs);

  if (trackingCode.program === TRACKING_CODE_PROGRAM.REFERRAL) {
    // Dynamically imported, not alongside the static imports above: this
    // function is reached (and narrowly mocked) by a very wide pre-existing
    // test suite, and a static import of lib/referral/settings.ts pulls in
    // models/settings.model.ts for real — which itself imports
    // DEFAULT_ATTRIBUTION_WINDOW_DAYS et al. from lib/affiliate/settings.ts,
    // a module several of those tests mock only partially. The same
    // reason lib/rewards/order-rewards.ts imports the commission engine
    // dynamically.
    const [{ getReferralSettings }, { isReferralCodeOpen }] = await Promise.all([
      import("@/lib/referral/settings"),
      import("@/lib/referral/code"),
    ]);
    // Re-checked fresh, never trusted from click time: the program can be
    // switched off, or the referrer's own code closed by the yearly cap
    // (P2-2), between the click and the order, weeks apart.
    const referralSettings = await getReferralSettings();
    if (!referralSettings.enabled || !(await isReferralCodeOpen(trackingCode.ownerUserId))) {
      return null;
    }

    const base: OrderAttribution = {
      program: "referral",
      trackingCodeId: trackingCode._id,
      code: trackingCode.code,
      ownerUserId: trackingCode.ownerUserId,
      source: "link",
      clickId,
      clickedAt,
      attributedAt: now,
    };
    if (await isSelfPurchase({ ownerUserId: trackingCode.ownerUserId, buyer })) {
      return { ...base, rejectedReason: "self" };
    }
    return base;
  }

  if (!affiliateSettings.enabled || trackingCode.program !== TRACKING_CODE_PROGRAM.AFFILIATE) {
    return null;
  }

  const affiliate = trackingCode.affiliateId
    ? await Affiliate.findById(trackingCode.affiliateId).lean()
    : null;
  if (!affiliate || affiliate.status !== AFFILIATE_STATUS.APPROVED) return null;

  const base: OrderAttribution = {
    program: "affiliate",
    trackingCodeId: trackingCode._id,
    code: trackingCode.code,
    ownerUserId: trackingCode.ownerUserId,
    source: "link",
    clickId,
    clickedAt,
    attributedAt: now,
  };

  if (await isSelfPurchase({ ownerUserId: trackingCode.ownerUserId, buyer })) {
    return { ...base, rejectedReason: "self" };
  }

  return { ...base, affiliateId: trackingCode.affiliateId };
}

/**
 * A buyer who is the tracking code's own owner — by account, or by the same
 * normalized email a guest checkout typed. Either one is "the affiliate
 * bought through their own link", which earns no commission.
 */
async function isSelfPurchase({
  ownerUserId,
  buyer,
}: {
  ownerUserId: Types.ObjectId;
  buyer: AttributionBuyer;
}): Promise<boolean> {
  if (buyer.userId && String(buyer.userId) === String(ownerUserId)) return true;

  const buyerEmail = normalizeGuestEmail(buyer.email ?? null);
  if (!buyerEmail) return false;

  const owner = await User.findById(ownerUserId).select("email").lean<{ email?: string } | null>();
  const ownerEmail = normalizeGuestEmail(owner?.email ?? null);
  return Boolean(ownerEmail && ownerEmail === buyerEmail);
}

/** The slice of `validateAndCalculateCoupon`'s result `pickAttribution` needs. */
export interface PickAttributionCoupon {
  source?: string;
  affiliateId?: string | Types.ObjectId | null;
  trackingCodeId?: string | Types.ObjectId | null;
  code?: string;
}

export interface PickAttributionInput {
  cookie: string | null | undefined;
  /**
   * The shopper app's `attributionCode` (P4-3): a plain affiliate code typed
   * or deep-linked into the app, where there is no browser and so no
   * `storify_aff` cookie to carry it. Only read when `cookie` resolves to
   * nothing — a signed-in web checkout never sends this.
   */
  attributionCode?: string | null;
  /** The coupon applied to this order, if any — from `validateAndCalculateCoupon`. */
  coupon?: PickAttributionCoupon | null;
  buyer: AttributionBuyer;
  now?: Date;
}

/**
 * The coupon branch of attribution (P4-1): an affiliate's own code, typed in
 * with no cookie at all — the whole point of a code is that it still credits
 * on another device or inside an app. D9's "code link-এর আগে" (a code beats
 * the link) means a coupon's mere PRESENCE decides the branch, not just its
 * success — a disabled affiliate's coupon yields no attribution at all
 * rather than falling back to whatever cookie happens to be riding along.
 */
async function resolveCouponAttribution({
  coupon,
  buyer,
  now = new Date(),
}: Pick<PickAttributionInput, "coupon" | "buyer" | "now">): Promise<OrderAttribution | null> {
  if (!coupon?.affiliateId) return null;
  if (!(await getAffiliateSettings()).enabled) return null;

  const affiliate = await Affiliate.findById(coupon.affiliateId).lean();
  if (!affiliate || affiliate.status !== AFFILIATE_STATUS.APPROVED) return null;

  const base: OrderAttribution = {
    program: "affiliate",
    trackingCodeId: coupon.trackingCodeId
      ? new Types.ObjectId(String(coupon.trackingCodeId))
      : undefined,
    code: coupon.code,
    ownerUserId: affiliate.userId,
    source: "coupon",
    attributedAt: now,
  };

  if (await isSelfPurchase({ ownerUserId: affiliate.userId, buyer })) {
    return { ...base, rejectedReason: "self" };
  }

  return { ...base, affiliateId: affiliate._id };
}

/**
 * The app branch of attribution (P4-3): the shopper typed or deep-linked a
 * plain code with no cookie behind it at all — "no window, the code is the
 * click" (the spec's own words): this checkout submission IS the click,
 * resolved live against the code's and its owner's *current* status, the
 * same re-checks `resolveCheckoutAttribution` makes for a cookie that may be
 * weeks old. No `AffiliateClick` row is written (there was no redirect to
 * log) and no `clickId`/`clickedAt` — `attributedAt` is the only timestamp.
 */
async function resolveCodeAttribution({
  attributionCode,
  buyer,
  now = new Date(),
}: Pick<PickAttributionInput, "attributionCode" | "buyer" | "now">): Promise<OrderAttribution | null> {
  const code = attributionCode?.trim().toUpperCase();
  if (!code) return null;

  const settings = await getAffiliateSettings();
  if (!settings.enabled) return null;

  const trackingCode = await TrackingCode.findOne({
    code,
    program: TRACKING_CODE_PROGRAM.AFFILIATE,
    status: TRACKING_CODE_STATUS.ACTIVE,
  }).lean();
  if (!trackingCode) return null;

  const affiliate = trackingCode.affiliateId
    ? await Affiliate.findById(trackingCode.affiliateId).lean()
    : null;
  if (!affiliate || affiliate.status !== AFFILIATE_STATUS.APPROVED) return null;

  const base: OrderAttribution = {
    program: "affiliate",
    trackingCodeId: trackingCode._id,
    code: trackingCode.code,
    ownerUserId: trackingCode.ownerUserId,
    source: "link",
    attributedAt: now,
  };

  if (await isSelfPurchase({ ownerUserId: trackingCode.ownerUserId, buyer })) {
    return { ...base, rejectedReason: "self" };
  }

  return { ...base, affiliateId: trackingCode.affiliateId };
}

/**
 * The single call every checkout path makes to decide an order's
 * attribution. An affiliate coupon on the order wins over any cookie or app
 * code (D9) — once one is present, it alone decides; with none, P0-2's
 * `/r/CODE` cookie resolves it as before, and — only when that resolves to
 * nothing, i.e. there is no cookie at all, the shopper app's own case —
 * `attributionCode` does.
 */
/**
 * The buyer's connection on the attribution snapshot: the IP hashed with the
 * click rows' own HMAC (never the address itself) and the browser's user
 * agent. The referral fraud check compares them with the referrer's, and a
 * cash-on-delivery order has no checkout attempt or payment row to read them
 * from — without these its connection signals never fired.
 */
export function withBuyerConnection(
  attribution: OrderAttribution | null,
  connection: { ip?: string | null; userAgent?: string | null },
): OrderAttribution | null {
  if (!attribution) return null;
  const ipHash = hashClientIp(connection.ip);
  const userAgent = clickUserAgent(connection.userAgent);
  return { ...attribution, ...(ipHash ? { ipHash } : {}), ...(userAgent ? { userAgent } : {}) };
}

export async function pickAttribution(
  input: PickAttributionInput,
): Promise<OrderAttribution | null> {
  if (input.coupon?.source === "affiliate") {
    return resolveCouponAttribution(input);
  }
  const cookieAttribution = await resolveCheckoutAttribution(input);
  if (cookieAttribution) return cookieAttribution;
  if (input.cookie) return null;
  return resolveCodeAttribution(input);
}

const OBJECT_ID_PATTERN = /^[a-f0-9]{24}$/;

/**
 * Carries an attribution snapshot across the one checkout path that cannot
 * read it back off anything of ours: a card payment. Stripe builds the order
 * from the cart once the webhook (or /verify, or the expiry cron) reports
 * success, long after the request that had the cookie is gone — so the
 * snapshot rides the PaymentIntent's own metadata, the same place
 * `encodeLineTaxSnapshot`/`encodeEligibleProductIds` already carry the rest
 * of what that webhook needs. No attribution encodes to `""`, matching this
 * codebase's own convention for an absent metadata value (`couponCode:
 * appliedCoupon?.code || ""`); `decodeAttributionMetadata` reads `""` back
 * as undefined.
 */
export function encodeAttributionMetadata(
  attribution: OrderAttribution | null | undefined,
): string {
  if (!attribution) return "";
  return JSON.stringify({
    program: attribution.program,
    trackingCodeId: attribution.trackingCodeId
      ? String(attribution.trackingCodeId)
      : undefined,
    code: attribution.code,
    ownerUserId: attribution.ownerUserId
      ? String(attribution.ownerUserId)
      : undefined,
    affiliateId: attribution.affiliateId
      ? String(attribution.affiliateId)
      : undefined,
    source: attribution.source,
    clickId: attribution.clickId ? String(attribution.clickId) : undefined,
    clickedAt: attribution.clickedAt?.toISOString(),
    attributedAt: attribution.attributedAt.toISOString(),
    rejectedReason: attribution.rejectedReason,
  });
}

/** The inverse of `encodeAttributionMetadata`. Malformed input decodes to undefined rather than throwing — a webhook must not 500 over a decoration. */
export function decodeAttributionMetadata(
  raw: string | null | undefined,
): OrderAttribution | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const program = parsed.program;
    const source = parsed.source;
    const attributedAtRaw = parsed.attributedAt;
    if (
      (program !== "affiliate" && program !== "referral") ||
      (source !== "link" && source !== "coupon") ||
      typeof attributedAtRaw !== "string"
    ) {
      return undefined;
    }
    const toObjectId = (value: unknown) =>
      typeof value === "string" && OBJECT_ID_PATTERN.test(value)
        ? new Types.ObjectId(value)
        : undefined;

    return {
      program,
      trackingCodeId: toObjectId(parsed.trackingCodeId),
      code: typeof parsed.code === "string" ? parsed.code : undefined,
      ownerUserId: toObjectId(parsed.ownerUserId),
      affiliateId: toObjectId(parsed.affiliateId),
      source,
      clickId: toObjectId(parsed.clickId),
      clickedAt:
        typeof parsed.clickedAt === "string" ? new Date(parsed.clickedAt) : undefined,
      attributedAt: new Date(attributedAtRaw),
      rejectedReason: parsed.rejectedReason === "self" ? "self" : undefined,
    };
  } catch {
    return undefined;
  }
}
