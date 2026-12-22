import "server-only";
import { Types } from "mongoose";
import { parsePhoneNumberFromString } from "libphonenumber-js/min";
import { Order, User, CustomerProfile } from "@/models";
import { ORDER_STATUS, PAYMENT_STATUS } from "@/config/app.config";
import { normalizePhoneNumber } from "@/lib/sms/phone";
import { hashClientIp } from "@/lib/affiliate/click-log";

/**
 * Identity normalizers and the "is this really a new customer?" check for
 * Refer & Earn's fraud defenses (P2-2). Nothing here writes anything — every
 * function is a pure normalizer or a read-only query.
 */

const GMAIL_DOMAINS = new Set(["gmail.com", "googlemail.com"]);

/**
 * Lowercase; on Gmail/Google Mail, drop dots and a `+tag` from the local
 * part (two inboxes that read as one to Gmail read as one here too);
 * elsewhere only the `+tag` is dropped, since dots are significant on most
 * other providers. Returns `undefined` for anything that isn't a plausible
 * `local@domain` string — callers treat that as "nothing to match on", not
 * as an error.
 */
export function normalizeEmail(raw: string | null | undefined): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim().toLowerCase();
  const at = trimmed.lastIndexOf("@");
  if (at <= 0 || at === trimmed.length - 1) return undefined;
  let local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);

  const plusIndex = local.indexOf("+");
  if (plusIndex >= 0) local = local.slice(0, plusIndex);
  if (GMAIL_DOMAINS.has(domain)) local = local.replace(/\./g, "");
  if (!local || !domain) return undefined;
  return `${local}@${domain}`;
}

/** Whether `email`'s domain is one Gmail folds dots/tags on (its own inbox, not just any provider). */
export function isGmailLikeEmail(normalizedEmail: string): boolean {
  const domain = normalizedEmail.split("@")[1];
  return Boolean(domain && GMAIL_DOMAINS.has(domain));
}

/**
 * E.164, via the same `libphonenumber-js` wrapper the rest of the app
 * already uses for SMS/checkout phone validation — never a fresh parser of
 * its own. `undefined` when it can't be parsed as a real number.
 */
export function normalizePhone(
  raw: string | null | undefined,
  options: { country?: unknown; defaultCountry?: unknown } = {},
): string | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  return normalizePhoneNumber(raw, options);
}

/**
 * A handful of plausible stored forms for an E.164 number — this codebase
 * has no normalized-phone field on `User`/`Order`/`CustomerProfile` (phone is
 * freeform everywhere it's stored), so an exact string match against
 * `normalizePhone`'s own output would miss a shopper who typed their number
 * without the country code. Bounded and cheap: still an indexed `$in`, not a
 * scan. Does not attempt to recover from wildly different formatting (extra
 * spaces, dashes survive since those are only ever introduced by display
 * formatting, not by what a shopper types into a plain text field) — good
 * enough for "the same account used the same digits twice", not a general
 * phone-matching engine.
 */
export function phoneQueryVariants(e164: string): string[] {
  const variants = new Set<string>([e164, e164.slice(1)]);
  const parsed = parsePhoneNumberFromString(e164);
  if (parsed?.nationalNumber) {
    variants.add(parsed.nationalNumber);
    variants.add(`0${parsed.nationalNumber}`);
  }
  return Array.from(variants);
}

interface AddressLike {
  street?: string;
  apartment?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
}

// Street words written either way ("100 Customer Avenue" / "100 Customer Ave").
const STREET_WORDS: Record<string, string> = {
  street: "st",
  avenue: "ave",
  road: "rd",
  boulevard: "blvd",
  drive: "dr",
  lane: "ln",
  court: "ct",
  apartment: "apt",
  suite: "ste",
  floor: "fl",
};

function addressPart(part: string | undefined): string {
  if (typeof part !== "string") return "";
  return part
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => STREET_WORDS[word] ?? word)
    .join(" ");
}

/**
 * The street (and apartment) with the postcode — or the city, when there is
 * no postcode — lowercase, punctuation stripped, common street words
 * shortened. State and country are left out: they are written too many ways
 * ("NY" / "New York", "USA" / "United States") for the same door to compare
 * equal, and the street with its postcode already names it. A plain string
 * so two addresses compare with `===`; not meant to be stored. No street, no
 * answer: a city alone is no evidence of the same address.
 */
export function normalizeAddress(address: AddressLike | null | undefined): string | undefined {
  if (!address) return undefined;
  const street = [addressPart(address.street), addressPart(address.apartment)].filter(Boolean).join(" ");
  if (!street) return undefined;
  const place = addressPart(address.postalCode).replace(/\s+/g, "") || addressPart(address.city);
  return place ? `${street} ${place}` : street;
}

/**
 * The same HMAC `AffiliateClick.ipHash` already uses (P0-2's
 * `hashClientIp`), reused rather than re-derived — the spec calls for
 * comparing a referrer's session/checkout IPs against click rows "একই
 * HMAC-এ" (through the same HMAC), which only works if every source hashes
 * with the identical key.
 */
export function hashIp(ip: string | null | undefined): string | undefined {
  return hashClientIp(ip);
}

function toObjectId(value: string | Types.ObjectId | null | undefined): Types.ObjectId | undefined {
  if (!value) return undefined;
  if (value instanceof Types.ObjectId) return value;
  return Types.ObjectId.isValid(value) ? new Types.ObjectId(value) : undefined;
}

const EARLIER_ORDER_FILTER = {
  $or: [
    {
      paymentStatus: {
        $in: [
          PAYMENT_STATUS.PAID,
          PAYMENT_STATUS.PARTIALLY_PAID,
          PAYMENT_STATUS.REFUNDED,
          PAYMENT_STATUS.PARTIALLY_REFUNDED,
        ],
      },
    },
    { status: ORDER_STATUS.DELIVERED },
  ],
};

/**
 * Every User whose email normalizes to `normalizedEmail`. An exact query
 * for non-Gmail domains (where normalization is a no-op beyond lowercase);
 * for Gmail/Google Mail, a domain-scoped candidate scan since dots can sit
 * anywhere in the local part and a store's existing accounts were never
 * written with this normalization applied.
 */
async function findUserIdsByEmail(normalizedEmail: string): Promise<Types.ObjectId[]> {
  if (isGmailLikeEmail(normalizedEmail)) {
    const candidates = await User.find({ email: /@(gmail|googlemail)\.com$/i })
      .select("_id email")
      .lean<{ _id: Types.ObjectId; email: string }[]>();
    return candidates.filter((u) => normalizeEmail(u.email) === normalizedEmail).map((u) => u._id);
  }
  const user = await User.findOne({ email: normalizedEmail }).select("_id").lean<{ _id: Types.ObjectId } | null>();
  return user ? [user._id] : [];
}

/** Every guest order's literal `guestEmail` that normalizes to `normalizedEmail`. */
async function findGuestEmailsMatching(normalizedEmail: string): Promise<string[]> {
  if (isGmailLikeEmail(normalizedEmail)) {
    const candidates = await Order.find({ guestEmail: /@(gmail|googlemail)\.com$/i })
      .select("guestEmail")
      .lean<{ guestEmail: string }[]>();
    return Array.from(
      new Set(candidates.map((o) => o.guestEmail).filter((email) => normalizeEmail(email) === normalizedEmail)),
    );
  }
  return [normalizedEmail];
}

/**
 * No earlier paid or delivered order under this account, this normalized
 * email (a registered account's own email, or a guest order's `guestEmail`)
 * or this normalized phone. Replaces `claimReferral`'s old `hasEarlierPaidOrder`
 * call at claim time (P2-1's own notes name this as the swap); P2-3 calls it
 * again on the friend's first order, passing `excludeOrderId` so that order
 * doesn't count as evidence against itself.
 *
 * Returns `true` (is new) when given nothing to check against at all — every
 * real caller passes at least an email.
 */
export async function isNewCustomer(params: {
  userId?: string | Types.ObjectId | null;
  email?: string | null;
  phone?: string | null;
  excludeOrderId?: string | Types.ObjectId | null;
}): Promise<boolean> {
  const identityConditions: Record<string, unknown>[] = [];

  const userId = toObjectId(params.userId);
  if (userId) identityConditions.push({ customerId: userId });

  const normalizedEmail = normalizeEmail(params.email);
  if (normalizedEmail) {
    const [guestEmails, userIds] = await Promise.all([
      findGuestEmailsMatching(normalizedEmail),
      findUserIdsByEmail(normalizedEmail),
    ]);
    if (guestEmails.length) identityConditions.push({ guestEmail: { $in: guestEmails } });
    if (userIds.length) identityConditions.push({ customerId: { $in: userIds } });
  }

  const normalizedPhone = normalizePhone(params.phone);
  if (normalizedPhone) {
    const variants = phoneQueryVariants(normalizedPhone);
    const [phoneUsers, phoneProfiles] = await Promise.all([
      User.find({ phone: { $in: variants } }).select("_id").lean<{ _id: Types.ObjectId }[]>(),
      CustomerProfile.find({ phone: { $in: variants } }).select("email").lean<{ email?: string }[]>(),
    ]);
    if (phoneUsers.length) identityConditions.push({ customerId: { $in: phoneUsers.map((u) => u._id) } });
    const guestEmailsFromProfiles = phoneProfiles.map((p) => p.email).filter((e): e is string => Boolean(e));
    if (guestEmailsFromProfiles.length) {
      identityConditions.push({ guestEmail: { $in: guestEmailsFromProfiles } });
    }
    identityConditions.push({ "shippingAddress.phone": { $in: variants } });
  }

  if (!identityConditions.length) return true;

  const filter: Record<string, unknown> = {
    $and: [{ $or: identityConditions }, EARLIER_ORDER_FILTER, { status: { $ne: ORDER_STATUS.CANCELLED } }],
  };
  const excludeOrderId = toObjectId(params.excludeOrderId);
  if (excludeOrderId) filter._id = { $ne: excludeOrderId };

  const earlierOrder = await Order.exists(filter);
  return !earlierOrder;
}
