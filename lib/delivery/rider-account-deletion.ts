import { USER_ROLES } from "@/config/app.config";
import type { AuditContext } from "@/lib/audit";
import { connectDB } from "@/lib/db";
import { DEMO_MODE_MESSAGE, isDemoModeEnabled } from "@/lib/demo-mode";
import { deleteOwnAccount, findAccountDeletionRefusal } from "@/lib/customers/account-deletion";
import { DeliveryJob, OPEN_DELIVERY_JOB_STATUSES } from "@/models/delivery-job.model";
import { RiderApplication, type IRiderApplication } from "@/models/rider-application.model";
import { RiderDocument, type IRiderDocument } from "@/models/rider-document.model";
import { RiderPayout, OPEN_RIDER_PAYOUT_STATUSES } from "@/models/rider-payout.model";
import { RiderPresence } from "@/models/rider-presence.model";
import { DUTY_SESSION_END_REASON } from "@/models/rider-duty-session.model";
import { RiderProfile } from "@/models/rider-profile.model";
import { RiderUpload } from "@/models/rider-upload.model";
import { getSettings } from "@/models/settings.model";
import { closeDutySession } from "./duty-sessions";
import { getRiderWallet } from "./wallet";
import { removeRiderFile } from "./uploads";

/**
 * A rider, or someone applying to be one, deleting their own account from the
 * Rider app (App Store 5.1.1(v), Google Play: an app that makes accounts lets
 * them be deleted).
 *
 * An applicant is a plain shopper account, and goes the way a shopper's does
 * (lib/customers/account-deletion.ts), with their application and its files.
 * A rider cannot walk away from what the store and they owe each other, and the
 * books are never edited ("nothing is ever deleted", module spec §8): they may
 * delete once they hold no parcel, no cash, are owed nothing and owe nothing,
 * and have no payout waiting. Their delivery history, wallet and payouts stay
 * as the store's records; their identity documents, location and payout
 * details do not.
 */

export type RiderDeletionReason =
  | "DEMO_MODE"
  | "NOT_ELIGIBLE"
  | "OPEN_JOBS"
  | "CASH_HELD"
  | "MONEY_OWED"
  | "PAYOUT_OPEN";

export interface RiderDeletionRefusal {
  reason: RiderDeletionReason;
  message: string;
  /** What the app may show beside the message: counts and amounts. */
  details?: Record<string, unknown>;
}

export type RiderAppAccountKind = "rider" | "applicant";

/** Whose account this is for the purpose of deleting it; null for anyone who has no business in the Rider app. */
export function riderAppAccountKind(role: string): RiderAppAccountKind | null {
  if (role === USER_ROLES.RIDER) return "rider";
  if (role === USER_ROLES.CUSTOMER) return "applicant";
  return null;
}

const cents = (amount: number) => Math.round(amount * 100) / 100;

/** Why this account may not delete itself yet, or null when it may. */
export async function findRiderAccountDeletionRefusal(
  userId: string,
  kind: RiderAppAccountKind,
): Promise<RiderDeletionRefusal | null> {
  if (isDemoModeEnabled()) return { reason: "DEMO_MODE", message: DEMO_MODE_MESSAGE };

  if (kind === "applicant") {
    const refusal = await findAccountDeletionRefusal(userId);
    return refusal
      ? { reason: refusal.reason === "DEMO_MODE" ? "DEMO_MODE" : "NOT_ELIGIBLE", message: refusal.message }
      : null;
  }

  await connectDB();
  const [openJobs, wallet, openPayouts, settings] = await Promise.all([
    DeliveryJob.countDocuments({ riderId: userId, status: { $in: OPEN_DELIVERY_JOB_STATUSES } }),
    getRiderWallet(userId),
    RiderPayout.countDocuments({ riderId: userId, status: { $in: OPEN_RIDER_PAYOUT_STATUSES } }),
    getSettings(),
  ]);
  const currency = wallet.currency || settings.general?.defaultCurrency || "USD";

  if (openJobs > 0) {
    return {
      reason: "OPEN_JOBS",
      message: "You still have parcels to deliver or bring back. Finish them first, then delete your account.",
      details: { jobs: openJobs },
    };
  }
  if (cents(wallet.cashHeld) > 0) {
    return {
      reason: "CASH_HELD",
      message: "You are holding the store's cash. Hand it in first, then delete your account.",
      details: { amount: cents(wallet.cashHeld), currency },
    };
  }
  if (openPayouts > 0) {
    return {
      reason: "PAYOUT_OPEN",
      message: "A payout is waiting for the store. Wait until it is paid or cancel it, then delete your account.",
      details: { payouts: openPayouts },
    };
  }
  if (cents(Math.abs(wallet.earnings)) > 0) {
    return {
      reason: "MONEY_OWED",
      message:
        wallet.earnings > 0
          ? "The store still owes you your earnings. Ask for a payout and wait until it is paid, then delete your account."
          : "You owe the store money. Settle with the store first, then delete your account.",
      details: { amount: cents(wallet.earnings), currency },
    };
  }
  return null;
}

/** Removes a stored file; one that cannot be removed is reported, never silently kept. */
async function removeFiles(keys: Array<string | undefined>, userId: string): Promise<void> {
  await Promise.all(
    keys.map(async (key) => {
      if (!key) return;
      const removed = await removeRiderFile(key).catch(() => false);
      if (!removed) console.error(`A rider file could not be removed for the deleted account ${userId}:`, key);
    }),
  );
}

/**
 * What leaves with the account: the application and its documents, the rider's
 * documents, their position, files uploaded and never used, and the payout
 * details on their profile (which stays as a closed shell the records point at).
 */
export async function eraseRiderAppData(userId: string): Promise<void> {
  await connectDB();

  const applications = await RiderApplication.find({ userId })
    .select("+documents.storageKey documents")
    .lean<IRiderApplication[]>();
  await removeFiles(
    applications.flatMap((application) => (application.documents ?? []).map((document) => document.storageKey)),
    userId,
  );
  await RiderApplication.deleteMany({ userId });

  const documents = await RiderDocument.find({ riderId: userId })
    .select("+current.storageKey +renewal.storageKey current renewal")
    .lean<IRiderDocument[]>();
  await removeFiles(
    documents.flatMap((document) => [document.current?.storageKey, document.renewal?.storageKey]),
    userId,
  );
  await RiderDocument.deleteMany({ riderId: userId });

  await RiderPresence.deleteMany({ riderId: userId });

  const unused = await RiderUpload.find({ userId, usedAt: { $exists: false } })
    .select("+storageKey")
    .lean<Array<{ storageKey?: string }>>();
  await removeFiles(unused.map((upload) => upload.storageKey), userId);
  await RiderUpload.deleteMany({ userId, usedAt: { $exists: false } });

  await RiderProfile.updateOne(
    { userId },
    { $set: { isActive: false, onDuty: false }, $unset: { payoutAccount: "", numberPlate: "" } },
  );
  await closeDutySession(userId, DUTY_SESSION_END_REASON.ACCOUNT_DELETED);
}

/** Deletes the account whose refusal check came back null, and what it leaves. */
export async function deleteRiderAppAccount(params: {
  userId: string;
  auditContext?: AuditContext;
}): Promise<void> {
  await eraseRiderAppData(params.userId);
  await deleteOwnAccount(params.userId, params.auditContext);
}
