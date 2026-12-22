import { createHash } from "node:crypto";
import { Types } from "mongoose";

/** The built-in _id index serializes concurrent claims without a new unique-index migration. */
export function referralIdentityId(email: string): Types.ObjectId {
  return new Types.ObjectId(createHash("sha256").update(`referral:${email}`).digest("hex").slice(0, 24));
}
