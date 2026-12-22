import "server-only";
import { createHash, createHmac } from "node:crypto";
import { AffiliateClick } from "@/models";
import { AffiliateClickClaim } from "@/models/affiliate-click-claim.model";
import { connectDB } from "@/lib/db";
import { financeQuery, financeSession, financeTransaction } from "@/lib/finance/transaction";
import type { TrackingCodeProgram } from "@/models/tracking-code.model";

/**
 * Click logging for `/r/{code}` — one `AffiliateClick` row per visitor, code
 * and 30-minute window, and the IP hash that goes on it.
 */

const DEDUPE_WINDOW_MS = 30 * 60 * 1000;
const IP_HASH_CONTEXT = "storify-affiliate-iphash";
/** Matches the model's own cap (models/affiliate-click.model.ts). */
const LANDING_PATH_MAX_LENGTH = 2048;
const USER_AGENT_MAX_LENGTH = 200;

function ipHashKey(secret: string): Buffer {
  return createHash("sha256").update(`${IP_HASH_CONTEXT}:${secret}`).digest();
}

/**
 * An HMAC of the client IP, never the address itself — the data model's own
 * rule for `AffiliateClick.ipHash` ("Raw IP রাখা হয় না"). A different derived
 * key than the attribution cookie's: one key, one purpose.
 */
export function hashClientIp(ip: string | null | undefined): string | undefined {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!ip || ip === "unknown" || !secret || !secret.trim()) return undefined;
  return createHmac("sha256", ipHashKey(secret)).update(ip).digest("hex");
}

/** A user agent as a click row stores it — what an order's must match to compare. */
export function clickUserAgent(userAgent: string | null | undefined): string | undefined {
  return userAgent?.slice(0, USER_AGENT_MAX_LENGTH) || undefined;
}

export interface RecordClickInput {
  trackingCodeId: string;
  code: string;
  program: TrackingCodeProgram;
  landingPath: string;
  referrerHost?: string;
  ipHash?: string;
  userAgent?: string;
  visitorId?: string;
  isBot: boolean;
  now?: Date;
}

/**
 * Logs one click, deduplicated per visitor, code and 30 minutes: a visitor
 * who clicks the same link three times in a row counts once toward the
 * numbers an affiliate's dashboard will show. `isBot` is recorded, not acted
 * on here — it is the click route's job to skip the cookie for one, not
 * this function's to skip the row.
 *
 * No visitorId (consent withheld, or the cookie write failed) means nothing
 * to dedupe against: the click is always logged.
 *
 * Always returns a click id — the deduplicated row's, when there is one —
 * so the caller can sign a cookie against it even on a repeat click: the
 * attribution cookie still refreshes to "last click" (D9) every time,
 * whether or not a fresh row was written for it.
 */
export async function recordAffiliateClick(
  input: RecordClickInput,
): Promise<{ clickId: string; deduped: boolean }> {
  const now = input.now ?? new Date();

  const findDuplicate = async () => {
    if (!input.visitorId) return null;
    const since = new Date(now.getTime() - DEDUPE_WINDOW_MS);
    const existing = await financeQuery(AffiliateClick.findOne({
      trackingCodeId: input.trackingCodeId,
      visitorId: input.visitorId,
      createdAt: { $gte: since },
    }))
      .sort({ createdAt: -1 })
      .select("_id")
      .lean<{ _id: { toString(): string } } | null>();
    return existing ? { clickId: existing._id.toString(), deduped: true } : null;
  };

  const record = async () => {
    const existing = await findDuplicate();
    if (existing) return existing;

    const data = {
      trackingCodeId: input.trackingCodeId,
      code: input.code,
      program: input.program,
      landingPath: input.landingPath.slice(0, LANDING_PATH_MAX_LENGTH),
      referrerHost: input.referrerHost,
      ipHash: input.ipHash,
      userAgent: clickUserAgent(input.userAgent),
      visitorId: input.visitorId,
      isBot: input.isBot,
      createdAt: now,
    };
    const session = financeSession();
    const click = session
      ? (await AffiliateClick.create([data], { session }))[0]
      : await AffiliateClick.create(data);
    return { clickId: String(click._id), deduped: false };
  };

  if (!input.visitorId) return record();
  await connectDB();
  const key = createHash("sha256").update(`${input.trackingCodeId}\0${input.visitorId}`).digest("hex");
  // Lock only this code/visitor pair, keeping the existing sliding window.
  // The claim and click commit together; a crash cannot reserve a lost click.
  for (let attempt = 0; ; attempt++) {
    try {
      return await financeTransaction("affiliate:record-click", async () => {
        // A conflict retry can return the winner's click without contending
        // on the claim again; repeat requests need no additional write.
        const existing = await findDuplicate();
        if (existing) return existing;
        await financeQuery(AffiliateClickClaim.findOneAndUpdate({ _id: key }, {
          $inc: { version: 1 }, $set: { expiresAt: new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000) },
        }, { upsert: true, returnDocument: "after" }));
        return record();
      });
    } catch (error) {
      // The very first concurrent upsert can lose to the newly committed
      // unique _id. Retry in a fresh transaction that can see that claim.
      if (financeSession() || attempt >= 2 || (error as { code?: number })?.code !== 11000) throw error;
    }
  }
}
