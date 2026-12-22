import "server-only";
import crypto from "node:crypto";
import * as z from "zod";
import { Types } from "mongoose";
import { Affiliate } from "@/models";
import { ValidationError } from "@/lib/api/errors";
import { AFFILIATE_PAYOUT_METHODS, type AffiliatePayoutMethod } from "@/lib/affiliate/settings";
import { isGatewayAccountPayoutMethod, isWalletPayoutMethod } from "@/lib/affiliate/payout-methods";

/**
 * An affiliate's payout details change in two steps: saved as `pending` at
 * once, applied to `payout` only once the link emailed to the account's own
 * address is opened. A stolen session can request a change but cannot read
 * the inbox that confirms it — the same reason a sign-in email change is
 * confirmed by the OLD address (lib/auth/own-email.ts) rather than the new
 * one, just aimed at the other end of the exchange: here it is the
 * destination of future money, not the sign-in identity, that a hijack must
 * not move alone.
 */

const PAYOUT_DETAILS_TOKEN_LIFETIME_MS = 24 * 60 * 60 * 1000;

function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

const BankDetailsSchema = z.object({
  accountName: z.string().trim().min(1).max(140),
  accountNumber: z.string().trim().min(1).max(60),
  bank: z.string().trim().min(1).max(140),
  branch: z.string().trim().max(140).optional(),
  routingOrSwift: z.string().trim().max(60).optional(),
});
const PaypalDetailsSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
});
/** A bKash or MTN MoMo number: digits, with an optional leading + and spaces or dashes between. */
const WalletDetailsSchema = z.object({
  number: z.string().trim().regex(/^\+?\d[\d\s-]{5,30}$/),
});
/** Any other gateway: the name on the account, and the account itself — a phone number, an email or an ID. */
const GatewayAccountDetailsSchema = z.object({
  accountName: z.string().trim().min(1).max(140),
  account: z.string().trim().min(3).max(140),
});

/** The shape `details` must have for each method; store_credit needs none. */
function parsePayoutDetails(
  method: AffiliatePayoutMethod,
  details: unknown,
): unknown {
  const schema =
    method === "bank"
      ? BankDetailsSchema
      : method === "paypal"
        ? PaypalDetailsSchema
        : isWalletPayoutMethod(method)
          ? WalletDetailsSchema
          : isGatewayAccountPayoutMethod(method)
            ? GatewayAccountDetailsSchema
            : null;
  if (!schema) return undefined;
  const result = schema.safeParse(details);
  if (!result.success) {
    const errors: Record<string, string[]> = {};
    for (const issue of result.error.issues) {
      const path = issue.path.length ? issue.path.join(".") : "_root";
      (errors[path] ??= []).push(issue.message);
    }
    throw new ValidationError(errors);
  }
  return result.data;
}

export type AffiliatePayoutRecord = {
  method?: AffiliatePayoutMethod;
  details?: unknown;
  currency?: string;
  pending?: {
    method?: AffiliatePayoutMethod;
    details?: unknown;
    currency?: string;
    tokenHash?: string;
    requestedAt?: Date;
    expiresAt?: Date;
  };
};

/**
 * Masks everything but the last 4 characters of any string value, recursively
 * — bank account numbers, wallet numbers, a PayPal email's local part. Used
 * everywhere payout details are shown except the admin's record dialog for a
 * user holding the payouts permission (P1-4's spec: "Details are masked
 * everywhere except...").
 */
export function maskPayoutDetails(details: unknown): unknown {
  if (typeof details === "string") {
    if (details.length <= 4) return "••••";
    return `••••${details.slice(-4)}`;
  }
  if (Array.isArray(details)) return details.map(maskPayoutDetails);
  if (details && typeof details === "object") {
    return Object.fromEntries(
      Object.entries(details as Record<string, unknown>).map(([key, value]) => [key, maskPayoutDetails(value)]),
    );
  }
  return details;
}

/**
 * The pending change, but only while the emailed link can still be opened.
 * `confirmAffiliatePayoutDetailsChange` refuses a link past `expiresAt`, so a
 * change past it is no longer "awaiting" anything and must not read as one.
 */
export function activePendingPayoutChange(
  payout: AffiliatePayoutRecord | null | undefined,
  now: Date = new Date(),
): NonNullable<AffiliatePayoutRecord["pending"]> | null {
  const pending = payout?.pending;
  if (!pending?.tokenHash || !pending.expiresAt) return null;
  return new Date(pending.expiresAt).getTime() > now.getTime() ? pending : null;
}

export type PayoutDetailsSummary = {
  /** Last four characters of a bank account or wallet number, or of a phone number or ID on a gateway. */
  accountLast4?: string;
  /** A PayPal address, or a gateway account that is one, with all but its first character and domain hidden. */
  email?: string;
};

function maskEmail(email: string): PayoutDetailsSummary {
  const at = email.lastIndexOf("@");
  return at > 0 ? { email: `${email[0]}•••${email.slice(at)}` } : {};
}

/**
 * Just enough of saved payout details for the account holder to recognise
 * which account is set — the same last-four idea as `maskPayoutDetails`, but
 * shaped per method (a mask of a PayPal address that keeps only its last four
 * characters says nothing). Never more than the mask itself reveals.
 */
export function summarizePayoutDetails(
  method: AffiliatePayoutMethod | null | undefined,
  details: unknown,
): PayoutDetailsSummary {
  if (!details || typeof details !== "object") return {};
  const record = details as Record<string, unknown>;
  if (method === "bank" || isWalletPayoutMethod(method)) {
    const raw = method === "bank" ? record.accountNumber : record.number;
    const accountNumber = typeof raw === "string" ? raw.trim() : "";
    return accountNumber.length > 4 ? { accountLast4: accountNumber.slice(-4) } : {};
  }
  if (method === "paypal") {
    return maskEmail(typeof record.email === "string" ? record.email.trim() : "");
  }
  if (method && isGatewayAccountPayoutMethod(method)) {
    const account = typeof record.account === "string" ? record.account.trim() : "";
    if (account.includes("@")) return maskEmail(account);
    return account.length > 4 ? { accountLast4: account.slice(-4) } : {};
  }
  return {};
}

/**
 * Saves a requested change as `pending` and returns the raw token to email —
 * never stored itself, only its hash (the same precaution as a password
 * reset link). Replaces any earlier pending change for this affiliate: only
 * the most recent request's link still works.
 */
export async function requestAffiliatePayoutDetailsChange(
  affiliateId: string,
  input: { method: AffiliatePayoutMethod; currency: string; details?: unknown },
): Promise<{ token: string }> {
  if (!AFFILIATE_PAYOUT_METHODS.includes(input.method)) {
    throw new ValidationError({ method: ["Choose a payout method"] });
  }
  if (!/^[A-Z]{3}$/.test(input.currency)) {
    throw new ValidationError({ currency: ["Choose a valid currency"] });
  }
  const details = parsePayoutDetails(input.method, input.details);
  const rawToken = crypto.randomBytes(32).toString("hex");
  const now = new Date();
  await Affiliate.updateOne(
    { _id: affiliateId },
    {
      $set: {
        "payout.pending": {
          method: input.method,
          details,
          currency: input.currency.toUpperCase(),
          tokenHash: hashToken(rawToken),
          requestedAt: now,
          expiresAt: new Date(now.getTime() + PAYOUT_DETAILS_TOKEN_LIFETIME_MS),
        },
      },
    },
  );
  return { token: rawToken };
}

/**
 * Applies a pending change whose link was opened within its 24 hours.
 * Matched by the token's hash alone — the confirm link carries no session,
 * the same as an email-verification link — so it also returns the affiliate
 * the change belonged to, for the confirmation page and its notice email.
 */
export async function confirmAffiliatePayoutDetailsChange(
  rawToken: string,
): Promise<{ affiliateId: string; method: AffiliatePayoutMethod; currency: string } | null> {
  const tokenHash = hashToken(rawToken);
  const affiliate = await Affiliate.findOne({
    "payout.pending.tokenHash": tokenHash,
    "payout.pending.expiresAt": { $gt: new Date() },
  })
    .select("payout.pending")
    .lean<{ _id: Types.ObjectId; payout?: AffiliatePayoutRecord } | null>();
  const pending = affiliate?.payout?.pending;
  if (!affiliate || !pending) return null;
  const updated = await Affiliate.updateOne(
    { _id: affiliate._id, "payout.pending.tokenHash": tokenHash },
    {
      $set: {
        "payout.method": pending.method,
        "payout.details": pending.details,
        "payout.currency": pending.currency,
      },
      $unset: { "payout.pending": "" },
    },
  );
  // Spent once: a second click of the same link, or one that lost the race
  // with a newer request, changes nothing.
  if (!updated.modifiedCount) return null;
  return {
    affiliateId: String(affiliate._id),
    method: pending.method as AffiliatePayoutMethod,
    currency: String(pending.currency),
  };
}
