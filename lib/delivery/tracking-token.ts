import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * The token a guest follows their rider with (module spec §11, §20). A guest
 * has no account, and looking an order up with its number and contact details
 * is held to a strict limit on purpose; following a parcel needs a request
 * every ten seconds. So the lookup that finds the order hands back this token,
 * good for that one order and for twelve hours, and the live map is read with
 * it (in a request body, never a link: it is not put in a URL, a cookie or an
 * analytics event).
 *
 * Signed with a key derived from the app's auth secret for this purpose alone,
 * so no other token made from the same secret opens here. No dots in it.
 */
const PURPOSE = "order-live-tracking:v1";
const TTL_MS = 12 * 60 * 60_000;
const SIGNATURE_LENGTH = 32;

function key(): Buffer | null {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || !secret.trim()) return null;
  return createHash("sha256").update(`${PURPOSE}:${secret}`, "utf8").digest();
}

const sign = (orderId: string, expires: string, signingKey: Buffer) =>
  createHmac("sha256", signingKey).update(`${orderId}:${expires}`).digest("base64url").slice(0, SIGNATURE_LENGTH);

/** A token for this order, or null when there is no secret to sign with. */
export function createOrderTrackingToken(orderId: string, now: Date = new Date()): string | null {
  const signingKey = key();
  if (!signingKey || !/^[0-9a-f]{24}$/i.test(orderId)) return null;
  const expires = Math.floor((now.getTime() + TTL_MS) / 1000).toString(36);
  return `${orderId}-${expires}-${sign(orderId, expires, signingKey)}`;
}

/** The order a token is good for, or null when it is forged, malformed or expired. */
export function readOrderTrackingToken(token: unknown, now: Date = new Date()): string | null {
  const signingKey = key();
  if (!signingKey || typeof token !== "string") return null;
  const match = /^([0-9a-f]{24})-([0-9a-z]{1,10})-([A-Za-z0-9_-]{32})$/i.exec(token);
  if (!match) return null;
  const [, orderId, expires, signature] = match;
  const expected = Buffer.from(sign(orderId, expires, signingKey));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  if (parseInt(expires, 36) * 1000 < now.getTime()) return null;
  return orderId;
}
