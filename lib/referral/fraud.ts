import "server-only";
import { Types } from "mongoose";
import { getAuthContext } from "@/lib/auth/auth";
import {
  User,
  Order,
  Referral,
  TrackingCode,
  AffiliateClick,
  CheckoutAttempt,
  PaymentTransaction,
  REFERRAL_FRAUD_DECISION,
  type ReferralFraudDecision,
} from "@/models";
import { normalizeEmail, normalizePhone, normalizeAddress, hashIp } from "@/lib/referral/identity";
import { isDisposableEmailDomain } from "@/lib/referral/disposable-domains";

/**
 * Referral fraud scoring (P2-2). Prefer flagging to blocking when a signal
 * is ambiguous — a shared office IP alone is `same_ip` (20), not the
 * `exact_identity_match` (100) that blocks outright; only an exact
 * normalized email/phone match with the referrer carries enough weight on
 * its own to cross most stores' `denyAt`.
 */

export interface FraudScoreResult {
  score: number;
  signals: string[];
}

interface AddressLike {
  street?: string;
  apartment?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  phone?: string;
}

export interface ScoreableOrder {
  _id: Types.ObjectId | string;
  guestEmail?: string | null;
  shippingAddress?: AddressLike | null;
  checkoutAttemptId?: Types.ObjectId | string | null;
  /** The buyer's connection as the order captured it (hashed IP, cut user agent). */
  attribution?: {
    ipHash?: string | null;
    userAgent?: string | null;
    clickId?: Types.ObjectId | string | null;
  } | null;
  createdAt?: Date;
}

export interface ScoreableReferral {
  _id: Types.ObjectId | string;
  referrerUserId: Types.ObjectId | string;
  refereeUserId?: Types.ObjectId | string | null;
  refereeEmailNorm?: string | null;
  refereePhoneNorm?: string | null;
  createdAt?: Date;
}

const WEIGHTS = {
  exactIdentity: 100,
  sameShippingAddress: 40,
  sameIpAndUserAgent: 35,
  sameIp: 20,
  similarEmail: 20,
  disposableDomain: 25,
  ipOrderBurst: 30,
  referrerWeeklyBurst: 20,
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;
const IP_BURST_WINDOW_DAYS = 7;
const IP_BURST_THRESHOLD = 3;
const WEEKLY_REFERRAL_WINDOW_DAYS = 7;
const WEEKLY_REFERRAL_THRESHOLD = 5;

/** Classic DP Levenshtein distance — short strings only (email local parts), no memoization needed. */
function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const curr = [i];
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr.push(Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost));
    }
    prev = curr;
  }
  return prev[n];
}

/** Close, not identical — a likely typo or a deliberate near-miss alias, not provably the same mailbox. */
function isSimilarEmail(a: string, b: string): boolean {
  if (a === b) return false;
  const distance = levenshtein(a, b);
  return distance > 0 && distance <= 2;
}

interface OrderContext {
  email?: string;
  phone?: string;
  shippingAddressNorm?: string;
  ipHash?: string;
  userAgent?: string;
}

/**
 * The friend's IP/user-agent at order time, resolved from the checkout that
 * produced the order — `CheckoutAttempt` when there was one (every gateway
 * checkout), falling back to `PaymentTransaction` (no `userAgent` stored
 * there, only `clientIp`) for the gateways that write transactions without
 * an attempt row. Orders with neither (cash on delivery with no card
 * attempt logged, a till sale, an admin-made order) resolve to no IP at
 * all — the IP-based signals simply don't fire for them, which is the
 * correct "nothing to compare" outcome, not a false negative.
 */
async function resolveOrderContext(order: ScoreableOrder): Promise<OrderContext> {
  let ipHash: string | undefined;
  let userAgent: string | undefined;

  if (order.checkoutAttemptId) {
    const attempt = await CheckoutAttempt.findById(order.checkoutAttemptId)
      .select("clientIp userAgent")
      .lean<{ clientIp?: string; userAgent?: string } | null>();
    ipHash = hashIp(attempt?.clientIp);
    userAgent = attempt?.userAgent || undefined;
  }
  if (!ipHash) {
    const transaction = await PaymentTransaction.findOne({ orderId: order._id })
      .sort({ createdAt: -1 })
      .select("clientIp")
      .lean<{ clientIp?: string } | null>();
    ipHash = hashIp(transaction?.clientIp);
  }
  // A cash-on-delivery order has neither: its connection is only on the
  // attribution snapshot checkout took.
  ipHash ??= order.attribution?.ipHash || undefined;
  userAgent ??= order.attribution?.userAgent || undefined;

  return {
    email: order.guestEmail || undefined,
    phone: order.shippingAddress?.phone || undefined,
    shippingAddressNorm: normalizeAddress(order.shippingAddress),
    ipHash,
    userAgent,
  };
}

interface ReferrerFingerprint {
  email?: string;
  phone?: string;
  addressNorms: Set<string>;
  ipHashes: Set<string>;
  userAgents: Set<string>;
}

/**
 * Everything on file for the referrer to compare the friend's order
 * against: their account email/phone/addresses, plus every IP/user-agent
 * their own sessions, the clicks on their own tracking codes, and their own
 * past checkout attempts have ever carried. Hashed consistently through
 * `hashIp` (P0-2's HMAC) so a raw session IP compares directly against an
 * already-hashed `AffiliateClick.ipHash`.
 *
 * A click row does not say who clicked, and the friend's own click is on the
 * referrer's code too: that click (and the rest from the same visitor) is
 * left out, or every friend would match their own connection.
 */
async function resolveReferrerFingerprint(
  referrerUserId: Types.ObjectId | string,
  friendClickId?: Types.ObjectId | string | null,
): Promise<ReferrerFingerprint> {
  const referrerId = String(referrerUserId);

  const [user, ownCodes, ctx, friendClick] = await Promise.all([
    User.findById(referrerId)
      .select("email phone addresses")
      .lean<{ email?: string; phone?: string; addresses?: AddressLike[] } | null>(),
    TrackingCode.find({ ownerUserId: referrerId }).select("_id").lean<{ _id: Types.ObjectId }[]>(),
    getAuthContext(),
    friendClickId && Types.ObjectId.isValid(String(friendClickId))
      ? AffiliateClick.findById(friendClickId).select("visitorId").lean<{ _id: Types.ObjectId; visitorId?: string } | null>()
      : Promise.resolve(null),
  ]);
  const friendsClicks: Record<string, unknown>[] = friendClick
    ? [{ _id: { $ne: friendClick._id } }, ...(friendClick.visitorId ? [{ visitorId: { $ne: friendClick.visitorId } }] : [])]
    : [];

  const [sessions, clicks, attempts] = await Promise.all([
    ctx.internalAdapter
      .listSessions(referrerId)
      .catch(() => [] as Array<{ ipAddress?: string | null; userAgent?: string | null }>),
    ownCodes.length
      ? AffiliateClick.find({ trackingCodeId: { $in: ownCodes.map((c) => c._id) }, ...(friendsClicks.length ? { $and: friendsClicks } : {}) })
          .select("ipHash userAgent")
          .limit(500)
          .lean<{ ipHash?: string; userAgent?: string }[]>()
      : Promise.resolve([]),
    CheckoutAttempt.find({ customerId: referrerId })
      .select("clientIp userAgent")
      .limit(500)
      .lean<{ clientIp?: string; userAgent?: string }[]>(),
  ]);

  const ipHashes = new Set<string>();
  const userAgents = new Set<string>();

  for (const session of sessions) {
    const hashed = hashIp(session.ipAddress ?? undefined);
    if (hashed) ipHashes.add(hashed);
    if (session.userAgent) userAgents.add(session.userAgent);
  }
  for (const click of clicks) {
    if (click.ipHash) ipHashes.add(click.ipHash);
    if (click.userAgent) userAgents.add(click.userAgent);
  }
  for (const attempt of attempts) {
    const hashed = hashIp(attempt.clientIp);
    if (hashed) ipHashes.add(hashed);
    if (attempt.userAgent) userAgents.add(attempt.userAgent);
  }

  const addressNorms = new Set<string>();
  for (const address of user?.addresses ?? []) {
    const norm = normalizeAddress(address);
    if (norm) addressNorms.add(norm);
  }

  return {
    email: normalizeEmail(user?.email),
    phone: normalizePhone(user?.phone),
    addressNorms,
    ipHashes,
    userAgents,
  };
}

/**
 * How many OTHER referred orders (any referrer) shared this exact IP hash
 * in the last `IP_BURST_WINDOW_DAYS` days — one browser/connection running
 * several "different" referrals through in a short window. Bounded to the
 * most recent 200 candidate referrals; this runs once per score, not on a
 * hot path.
 */
async function countReferredOrdersSharingIp(
  ipHash: string,
  since: Date,
  excludeReferralId: Types.ObjectId | string,
): Promise<number> {
  const candidates = await Referral.find({
    _id: { $ne: excludeReferralId },
    orderId: { $exists: true },
    createdAt: { $gte: since },
  })
    .select("orderId")
    .limit(200)
    .lean<{ orderId?: Types.ObjectId }[]>();
  if (!candidates.length) return 0;

  const orderIds = candidates.map((c) => c.orderId).filter((id): id is Types.ObjectId => Boolean(id));
  if (!orderIds.length) return 0;

  const orders = await Order.find({ _id: { $in: orderIds } })
    .select("_id guestEmail shippingAddress checkoutAttemptId attribution.ipHash attribution.userAgent")
    .lean<ScoreableOrder[]>();

  let count = 0;
  for (const candidateOrder of orders) {
    const context = await resolveOrderContext(candidateOrder);
    if (context.ipHash && context.ipHash === ipHash) count += 1;
  }
  return count;
}

/**
 * The spec's weighted signals, summed and capped at 100. Card-fingerprint
 * matching (worth 50 in the spec) is not implemented: Storify persists no
 * Stripe `card.fingerprint`/brand/last4 anywhere today (confirmed by
 * grepping every Stripe-touching file under `lib/payments/`) — the signal
 * simply never fires, rather than silently always firing or throwing. Said
 * here and in this session's notes, not left to be discovered later.
 */
export async function scoreReferral(
  referral: ScoreableReferral,
  order: ScoreableOrder,
): Promise<FraudScoreResult> {
  const signals: string[] = [];
  let score = 0;
  const add = (points: number, label: string) => {
    score += points;
    signals.push(label);
  };

  const [referrerFingerprint, orderContext, friendUser] = await Promise.all([
    resolveReferrerFingerprint(referral.referrerUserId, order.attribution?.clickId),
    resolveOrderContext(order),
    referral.refereeUserId
      ? User.findById(referral.refereeUserId)
          .select("email phone")
          .lean<{ email?: string; phone?: string } | null>()
      : Promise.resolve(null),
  ]);

  const friendEmail =
    normalizeEmail(orderContext.email) ??
    normalizeEmail(referral.refereeEmailNorm) ??
    normalizeEmail(friendUser?.email);
  const friendPhone =
    normalizePhone(orderContext.phone) ??
    (referral.refereePhoneNorm || undefined) ??
    normalizePhone(friendUser?.phone);

  // 1. Exact identity match with the referrer (email or phone) — otherwise,
  // a near-miss email.
  const exactMatch =
    Boolean(friendEmail && referrerFingerprint.email && friendEmail === referrerFingerprint.email) ||
    Boolean(friendPhone && referrerFingerprint.phone && friendPhone === referrerFingerprint.phone);
  if (exactMatch) {
    add(WEIGHTS.exactIdentity, "exact_identity_match");
  } else if (friendEmail && referrerFingerprint.email && isSimilarEmail(friendEmail, referrerFingerprint.email)) {
    add(WEIGHTS.similarEmail, "similar_email");
  }

  // 2. Same shipping address as one the referrer has on file.
  if (orderContext.shippingAddressNorm && referrerFingerprint.addressNorms.has(orderContext.shippingAddressNorm)) {
    add(WEIGHTS.sameShippingAddress, "same_shipping_address");
  }

  // 3. Card fingerprint — see docstring; intentionally never fires.

  // 4/5. Same IP, with or without the same user agent too (the stronger of
  // the two is kept, never both — they are not independent evidence).
  if (orderContext.ipHash && referrerFingerprint.ipHashes.has(orderContext.ipHash)) {
    if (orderContext.userAgent && referrerFingerprint.userAgents.has(orderContext.userAgent)) {
      add(WEIGHTS.sameIpAndUserAgent, "same_ip_and_user_agent");
    } else {
      add(WEIGHTS.sameIp, "same_ip");
    }
  }

  // 6. Disposable email domain.
  if (friendEmail && isDisposableEmailDomain(friendEmail)) {
    add(WEIGHTS.disposableDomain, "disposable_email_domain");
  }

  // 7. A burst of referred orders from one IP.
  if (orderContext.ipHash) {
    const since = new Date((order.createdAt ?? new Date()).getTime() - IP_BURST_WINDOW_DAYS * DAY_MS);
    const burst = await countReferredOrdersSharingIp(orderContext.ipHash, since, referral._id);
    if (burst > IP_BURST_THRESHOLD) add(WEIGHTS.ipOrderBurst, "ip_order_burst");
  }

  // 8. A burst of referrals from this referrer.
  const weekAgo = new Date((referral.createdAt ?? new Date()).getTime() - WEEKLY_REFERRAL_WINDOW_DAYS * DAY_MS);
  const weeklyCount = await Referral.countDocuments({
    referrerUserId: referral.referrerUserId,
    createdAt: { $gte: weekAgo },
    _id: { $ne: referral._id },
  });
  if (weeklyCount > WEEKLY_REFERRAL_THRESHOLD) add(WEIGHTS.referrerWeeklyBurst, "referrer_weekly_burst");

  return { score: Math.min(score, 100), signals };
}

/**
 * Below `reviewAt`: `auto`. From `reviewAt` up to (not including) `denyAt`:
 * `review`. At or above `denyAt`: `deny`. `getReferralSettings()` already
 * guarantees `denyAt >= reviewAt`, so the bands never overlap or invert.
 */
export function decide(
  score: number,
  settings: { fraud: { reviewAt: number; denyAt: number } },
): ReferralFraudDecision {
  if (score >= settings.fraud.denyAt) return REFERRAL_FRAUD_DECISION.DENY;
  if (score >= settings.fraud.reviewAt) return REFERRAL_FRAUD_DECISION.REVIEW;
  return REFERRAL_FRAUD_DECISION.AUTO;
}
