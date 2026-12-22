import { createTrackingCode } from "@/lib/catalog/promotion-codes";
import "server-only";
import { Types } from "mongoose";
import {
  Affiliate,
  AFFILIATE_STATUS,
  Coupon,
  TrackingCode,
  TRACKING_CODE_PROGRAM,
  TRACKING_CODE_STATUS,
  type IAffiliate,
  type ITrackingCode,
} from "@/models";
import { AuthorizationError, ConflictError, NotFoundError, ValidationError } from "@/lib/api/errors";

/**
 * Words a tracking code may never be, beyond the shape rule in
 * `isValidTrackingCode`: the platform's own short names, and every top-level
 * route segment the storefront serves (`app/[locale]/(store)`, route groups
 * and files excluded). `/r/ADMIN` or `/r/CART` would be a redirect that
 * nobody could ever tell apart from the real page.
 *
 * A literal list rather than a filesystem read: the storefront's routes are
 * fixed at build time, and reading `app/` at runtime depends on a directory
 * tree a serverless bundler is not guaranteed to keep in the shape the
 * source repo has it. Kept in sync by hand when a top-level route is added
 * or removed.
 */
export const RESERVED_TRACKING_CODES = [
  "ADMIN",
  "API",
  "R",
  "STORIFY",
  "ABOUT",
  "ACCESSIBILITY",
  "ACCOUNT",
  "ACCOUNT-DELETION",
  "AFFILIATE",
  "AFFILIATE-TERMS",
  "BECOME-VENDOR",
  "BLOG",
  "BRANDS",
  "CART",
  "CATEGORIES",
  "CHECKOUT",
  "COLLECTIONS",
  "COMPARE",
  "CONTACT",
  "COOKIES",
  "DEV",
  "DRAFT",
  "FAQ",
  "MARKETING",
  "ORDER",
  "PAGES",
  "PRE-ORDER",
  "PRIVACY",
  "PRODUCTS",
  "RETURNS",
  "STORE",
  "TEMPLATES",
  "TERMS",
  "TRACK-ORDER",
  "UNCACHED",
  "UNSUBSCRIBE",
  "VENDOR-STORE-PREVIEW",
  "VENDORS",
] as const;

const RESERVED_SET = new Set<string>(RESERVED_TRACKING_CODES);

/** Trim and uppercase — the one normal form every code is compared in. */
export function normalizeTrackingCode(value: string): string {
  return value.trim().toUpperCase();
}

/**
 * 3-20 characters, A-Z and 0-9, with a hyphen allowed only between two other
 * characters (never first or last — `-CODE` or `CODE-` reads as a typo, not
 * a code). Expects an already-normalized (trimmed, uppercase) string.
 */
export function isValidTrackingCode(code: string): boolean {
  return /^[A-Z0-9][A-Z0-9-]{1,18}[A-Z0-9]$/.test(code);
}

/** Expects an already-normalized (trimmed, uppercase) string. */
export function isReservedTrackingCode(code: string): boolean {
  return RESERVED_SET.has(code);
}

/**
 * Unique across TrackingCode AND Coupon, case-insensitive — a tracking code
 * also has to work as a coupon code wherever a buyer types one in by hand
 * (P4-1), and a merchant's existing coupon must not be silently shadowed by
 * a new affiliate link.
 */
export async function isTrackingCodeAvailable(code: string): Promise<boolean> {
  const normalized = normalizeTrackingCode(code);
  const [trackingCodeExists, couponExists] = await Promise.all([
    TrackingCode.exists({ code: normalized }),
    Coupon.exists({ code: normalized }),
  ]);
  return !trackingCodeExists && !couponExists;
}

const CODE_DIGITS = 4;
const MAX_GENERATE_ATTEMPTS = 20;

function randomDigits(length: number): string {
  return Math.floor(Math.random() * 10 ** length)
    .toString()
    .padStart(length, "0");
}

/**
 * Letters from `name` (non-alphanumeric stripped, uppercased) plus 4 random
 * digits, retried on a reserved word or a collision with an existing
 * tracking code or coupon. `name` is trusted to produce a sensible prefix —
 * callers pass the applicant's own name or store name, never raw user text
 * meant to BE the code (that path is `normalizeTrackingCode` instead).
 */
export async function generateTrackingCode(name: string): Promise<string> {
  // Letters only — a digit already in `name` would be indistinguishable
  // from the random suffix, and this is what "letters from the name" means.
  const letters = name.toUpperCase().replace(/[^A-Z]/g, "");
  // Leaves room for the 4 digits within the 20-character ceiling.
  const prefix = (letters.slice(0, 20 - CODE_DIGITS) || "AFF").padEnd(3, "X");

  for (let attempt = 0; attempt < MAX_GENERATE_ATTEMPTS; attempt++) {
    const candidate = `${prefix}${randomDigits(CODE_DIGITS)}`;
    if (isReservedTrackingCode(candidate)) continue;
    if (!isValidTrackingCode(candidate)) continue;
    if (await isTrackingCodeAvailable(candidate)) return candidate;
  }
  throw new Error(
    `Could not generate a unique tracking code for "${name}" after ${MAX_GENERATE_ATTEMPTS} attempts`,
  );
}

/**
 * The caller's own `Affiliate` row, approved — every campaign-code route
 * needs exactly this check first, so a pending, rejected, suspended or
 * banned applicant never reaches the code-creation logic below. A suspended
 * or banned affiliate keeps their existing codes (the click route alone
 * decides whether they still earn anything), but makes no new ones.
 */
export async function requireApprovedAffiliate(userId: string): Promise<IAffiliate> {
  const affiliate = await Affiliate.findOne({ userId });
  if (!affiliate) throw new NotFoundError("Affiliate");
  if (affiliate.status !== AFFILIATE_STATUS.APPROVED) {
    throw new AuthorizationError("Your affiliate account is not approved.");
  }
  return affiliate;
}

/**
 * The most campaign codes one affiliate may keep active at once (the main code
 * is not one of them). A disabled code stays listed with its numbers but no
 * longer takes a slot, since nothing can delete it.
 */
export const MAX_AFFILIATE_CAMPAIGN_CODES = 5;

/**
 * The affiliate's main code: the one `approve` mints and the affiliate can
 * never rename or disable. Idempotent — an affiliate reinstated after a
 * suspension, or approved a second time by mistake, gets the same row back
 * rather than a new one, so "exactly one main code" holds regardless of how
 * many times `approve` runs.
 */
export async function ensureAffiliateMainCode(params: {
  affiliateId: string | Types.ObjectId;
  ownerUserId: string | Types.ObjectId;
  name: string;
}): Promise<ITrackingCode> {
  const existing = await TrackingCode.findOne({
    affiliateId: params.affiliateId,
    isMain: true,
  });
  if (existing) return existing;

  const code = await generateTrackingCode(params.name);
  return createTrackingCode({
    code,
    program: TRACKING_CODE_PROGRAM.AFFILIATE,
    ownerUserId: params.ownerUserId,
    affiliateId: params.affiliateId,
    isMain: true,
    status: TRACKING_CODE_STATUS.ACTIVE,
  });
}

/** Every code (main and campaign) this affiliate holds, main first. */
export async function listAffiliateCodes(
  affiliateId: string | Types.ObjectId,
): Promise<ITrackingCode[]> {
  return TrackingCode.find({ affiliateId }).sort({ isMain: -1, createdAt: 1 });
}

/** A new campaign code, refused past `MAX_AFFILIATE_CAMPAIGN_CODES` active ones. */
export async function createAffiliateCampaignCode(params: {
  affiliateId: string | Types.ObjectId;
  ownerUserId: string | Types.ObjectId;
  label: string;
  nameSeed: string;
}): Promise<ITrackingCode> {
  const label = params.label.trim();
  if (!label) throw new ValidationError({ label: ["A label is required."] });

  const count = await TrackingCode.countDocuments({
    affiliateId: params.affiliateId,
    isMain: { $ne: true },
    status: TRACKING_CODE_STATUS.ACTIVE,
  });
  if (count >= MAX_AFFILIATE_CAMPAIGN_CODES) {
    throw new ConflictError(
      `You may have at most ${MAX_AFFILIATE_CAMPAIGN_CODES} active campaign codes. Disable one to add another.`,
    );
  }

  const code = await generateTrackingCode(params.nameSeed || label);
  return createTrackingCode({
    code,
    program: TRACKING_CODE_PROGRAM.AFFILIATE,
    ownerUserId: params.ownerUserId,
    affiliateId: params.affiliateId,
    isMain: false,
    label,
    status: TRACKING_CODE_STATUS.ACTIVE,
  });
}

/** The affiliate's own campaign code, loaded with its ownership and "not the main code" checked. */
async function loadOwnCampaignCode(
  affiliateId: string | Types.ObjectId,
  trackingCodeId: string,
): Promise<ITrackingCode> {
  const code = await TrackingCode.findOne({ _id: trackingCodeId, affiliateId });
  if (!code) throw new NotFoundError("Tracking code");
  if (code.isMain) {
    throw new ConflictError("The main code cannot be changed here.");
  }
  return code;
}

export async function renameAffiliateCampaignCode(params: {
  affiliateId: string | Types.ObjectId;
  trackingCodeId: string;
  label: string;
}): Promise<ITrackingCode> {
  const label = params.label.trim();
  if (!label) throw new ValidationError({ label: ["A label is required."] });
  const code = await loadOwnCampaignCode(params.affiliateId, params.trackingCodeId);
  code.label = label;
  await code.save();
  return code;
}

export async function disableAffiliateCampaignCode(params: {
  affiliateId: string | Types.ObjectId;
  trackingCodeId: string;
}): Promise<ITrackingCode> {
  const code = await loadOwnCampaignCode(params.affiliateId, params.trackingCodeId);
  code.status = TRACKING_CODE_STATUS.DISABLED;
  await code.save();
  return code;
}
