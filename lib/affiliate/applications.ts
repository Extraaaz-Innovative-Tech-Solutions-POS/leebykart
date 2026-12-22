import "server-only";
import * as z from "zod";
import { Affiliate, AFFILIATE_STATUS, type IAffiliate } from "@/models";
import { holdsTeamRole } from "@/lib/access/staff-role";
import { normalizeChannelUrl } from "@/lib/affiliate/channel-url";

/** How an applicant says they promote. Matches the spec's six options exactly. */
const AFFILIATE_CHANNEL_TYPES = [
  "website",
  "youtube",
  "facebook",
  "instagram",
  "tiktok",
  "other",
] as const;
export type AffiliateChannelType = (typeof AFFILIATE_CHANNEL_TYPES)[number];

/** Where the applicant's audience falls. No exact size is asked for — a bucket is enough to review. */
export const AFFILIATE_AUDIENCE_RANGES = [
  "under_1k",
  "1k_10k",
  "10k_100k",
  "100k_1m",
  "over_1m",
] as const;
export type AffiliateAudienceRange = (typeof AFFILIATE_AUDIENCE_RANGES)[number];

const CHANNEL_DELIMITER = "|";

/** `{type, url}` -> the plain string `IAffiliateApplication.channels` stores. */
export function encodeAffiliateChannel(channel: {
  type: AffiliateChannelType;
  url: string;
}): string {
  return `${channel.type}${CHANNEL_DELIMITER}${channel.url}`;
}

/** The reverse of `encodeAffiliateChannel`; tolerant of anything stored before this shape existed. */
export function decodeAffiliateChannel(
  stored: string,
): { type: AffiliateChannelType | "other"; url: string } {
  const index = stored.indexOf(CHANNEL_DELIMITER);
  if (index < 0) return { type: "other", url: stored };
  const type = stored.slice(0, index);
  const url = stored.slice(index + 1);
  return {
    type: (AFFILIATE_CHANNEL_TYPES as readonly string[]).includes(type)
      ? (type as AffiliateChannelType)
      : "other",
    url,
  };
}

const AffiliateChannelInputSchema = z.object({
  type: z.enum(AFFILIATE_CHANNEL_TYPES),
  url: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .transform((value, context) => {
      const url = normalizeChannelUrl(value);
      if (!url) {
        context.addIssue({ code: "custom", message: "Enter a link to your channel, like https://instagram.com/yourname" });
        return z.NEVER;
      }
      return url;
    }),
});

const AFFILIATE_APPLICATION_PLAN_MAX_LENGTH = 1000;

export const AffiliateApplicationSchema = z.object({
  channels: z.array(AffiliateChannelInputSchema).min(1).max(10),
  audienceRange: z.enum(AFFILIATE_AUDIENCE_RANGES),
  plan: z.string().trim().min(1).max(AFFILIATE_APPLICATION_PLAN_MAX_LENGTH),
  country: z
    .string()
    .trim()
    .length(2)
    .transform((value) => value.toUpperCase()),
  termsAccepted: z.literal(true),
  disclosurePromise: z.literal(true),
});
export type AffiliateApplicationInput = z.infer<typeof AffiliateApplicationSchema>;

export const AFFILIATE_REAPPLY_COOLDOWN_MS = 24 * 60 * 60 * 1000;

export type AffiliateEligibilityReason =
  /** Staff and admins run the program, so they cannot also be paid by it. */
  | "staff_or_admin"
  /** Already pending, approved, suspended or banned — one application per person. */
  | "already_applied"
  /** Rejected too recently — one new attempt per day (spec). */
  | "cooldown";

export type AffiliateEligibility =
  | { ok: true }
  | { ok: false; reason: AffiliateEligibilityReason; retryAt?: Date };

/**
 * Who may apply right now: not staff or an admin (D4), and either no
 * `Affiliate` row yet or one that was rejected more than a day ago. A
 * pending, approved, suspended or banned affiliate may not apply again —
 * there is already exactly one row for them, and it is not this call's job
 * to change its status.
 */
export async function checkAffiliateApplicationEligibility(user: {
  role?: string | null;
  roles?: unknown;
}): Promise<AffiliateEligibility> {
  if (holdsTeamRole(user)) return { ok: false, reason: "staff_or_admin" };
  return { ok: true };
}

/** The same check, once the caller's existing `Affiliate` row (if any) is in hand. */
export function eligibilityFromExistingAffiliate(
  existing: Pick<IAffiliate, "status" | "review"> | null,
): AffiliateEligibility {
  if (!existing) return { ok: true };
  if (existing.status !== AFFILIATE_STATUS.REJECTED) {
    return { ok: false, reason: "already_applied" };
  }
  const reviewedAt = existing.review?.at ? new Date(existing.review.at) : null;
  if (!reviewedAt) return { ok: true };
  const retryAt = new Date(reviewedAt.getTime() + AFFILIATE_REAPPLY_COOLDOWN_MS);
  if (Date.now() < retryAt.getTime()) {
    return { ok: false, reason: "cooldown", retryAt };
  }
  return { ok: true };
}

/** The full eligibility check an API route makes: role, then the existing row. */
export async function resolveAffiliateApplicationEligibility(user: {
  id: string;
  role?: string | null;
  roles?: unknown;
}): Promise<AffiliateEligibility> {
  const roleCheck = await checkAffiliateApplicationEligibility(user);
  if (!roleCheck.ok) return roleCheck;
  const existing = await Affiliate.findOne({ userId: user.id })
    .select("status review")
    .lean();
  return eligibilityFromExistingAffiliate(existing);
}

/**
 * Apply, or re-apply after a stale rejection: one `Affiliate` row per user
 * (the model's unique index), so a re-application overwrites the same row
 * rather than creating a second one. Resets `review` — a fresh application
 * starts with no decision against it.
 */
export async function submitAffiliateApplication(
  userId: string,
  input: AffiliateApplicationInput,
  termsVersion: string,
): Promise<IAffiliate> {
  const now = new Date();
  const channels = input.channels.map(encodeAffiliateChannel);
  const website = input.channels.find((channel) => channel.type === "website")?.url;

  const affiliate = await Affiliate.findOneAndUpdate(
    { userId },
    {
      $set: {
        status: AFFILIATE_STATUS.PENDING,
        application: {
          website,
          channels,
          audienceRange: input.audienceRange,
          plan: input.plan,
          country: input.country,
          termsVersion,
          acceptedAt: now,
        },
        review: {},
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
  return affiliate;
}
