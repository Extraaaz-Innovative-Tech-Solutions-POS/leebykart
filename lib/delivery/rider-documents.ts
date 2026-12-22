import { Types } from "mongoose";
import { NotFoundError } from "@/lib/api/errors";
import { audit, type AuditContext } from "@/lib/audit";
import { connectDB } from "@/lib/db";
import { RiderDocument, type IRiderDocument, type IRiderDocumentFile } from "@/models/rider-document.model";
import { RiderProfile } from "@/models/rider-profile.model";
import { User } from "@/models/user.model";
import { applicationRefusal, checkedExpiry, uploadRefusal, validationRefusal } from "./application";
import { RIDER_FORM_REGISTRY, startOfUtcDay } from "./application-form";
import type { DeliverySay } from "./copy";
import {
  notifyRiderOfDocumentExpiry,
  notifyRiderOfRenewalDecision,
  notifyTeamOfDocumentExpiry,
  notifyTeamOfRenewal,
} from "./onboarding-notify";
import { addDays, loadOnboardingSettings } from "./onboarding-settings";
import { DUTY_SESSION_END_REASON } from "@/models/rider-duty-session.model";
import { closeDutySession } from "./duty-sessions";
import { clearRiderPresence } from "./tracking";
import { RiderUploadError, removePrivateDocument, storePrivateDocument } from "./uploads";

/**
 * A rider's documents and their expiry (module spec §3). The store reminds the
 * rider and the reviewers before one expires; once a document needed for work
 * has expired the rider cannot go on duty or receive new jobs (they can finish
 * the jobs they hold) until they upload a renewal and a reviewer accepts it.
 *
 * A document is valid through the day it names: it has expired from the next
 * day (UTC calendar days, as the date was entered).
 */

const DAY = 24 * 60 * 60 * 1000;

/** Whether a document's expiry date has passed. */
export function isExpired(expiresOn: Date | undefined | null, now: Date): boolean {
  return Boolean(expiresOn) && startOfUtcDay(now).getTime() > startOfUtcDay(expiresOn as Date).getTime();
}

/** Days from today to the expiry date: zero on the day itself, negative once past. */
export function daysLeft(expiresOn: Date, now: Date): number {
  return Math.round((startOfUtcDay(expiresOn).getTime() - startOfUtcDay(now).getTime()) / DAY);
}

export type DocumentStatus = "valid" | "expiring" | "expired" | "under_review";

/**
 * Where a document stands. A renewal waiting for a reviewer is `under_review`;
 * otherwise by its date: expired, within the first reminder window (`expiring`),
 * or valid (also a document that never expires).
 */
export function documentStatus(
  document: Pick<IRiderDocument, "current" | "renewal">,
  now: Date,
  firstReminderDays: number,
): DocumentStatus {
  if (document.renewal) return "under_review";
  const expiresOn = document.current.expiresOn;
  if (!expiresOn) return "valid";
  if (isExpired(expiresOn, now)) return "expired";
  return daysLeft(expiresOn, now) <= firstReminderDays ? "expiring" : "valid";
}

/**
 * Pauses or un-pauses a rider by their documents: paused while any document
 * needed for work is expired, free once none is. Pausing also takes them off
 * duty — they finish the jobs they hold but get no new ones. Safe to repeat.
 */
export async function syncDocumentPause(
  riderId: string,
  now: Date = new Date(),
): Promise<{ paused: boolean; changed: boolean }> {
  await connectDB();
  const documents = await RiderDocument.find({ riderId, neededForWork: true })
    .select("current.expiresOn")
    .lean<Array<{ current?: { expiresOn?: Date } }>>();
  const expired = documents.some((document) => isExpired(document.current?.expiresOn, now));
  if (expired) {
    const result = await RiderProfile.updateOne(
      { userId: riderId, documentsPausedAt: { $exists: false } },
      { $set: { documentsPausedAt: now, onDuty: false } },
    );
    const changed = (result.modifiedCount ?? 0) > 0;
    // Off duty means no more sharing: the rider's position goes with it.
    if (changed) {
      await closeDutySession(riderId, DUTY_SESSION_END_REASON.DOCUMENTS_PAUSED, now);
      await clearRiderPresence(riderId);
    }
    return { paused: true, changed };
  }
  const result = await RiderProfile.updateOne({ userId: riderId, documentsPausedAt: { $exists: true } }, { $unset: { documentsPausedAt: 1 } });
  return { paused: false, changed: (result.modifiedCount ?? 0) > 0 };
}

/** A document's label in the reader's language: the store's own wording when it changed it, the localized default otherwise. */
export function documentLabel(document: Pick<IRiderDocument, "key" | "label">, say?: DeliverySay): string {
  const registryField = RIDER_FORM_REGISTRY.flatMap((step) => step.fields).find((field) => field.key === document.key);
  const stored = document.label || registryField?.defaultLabel || document.key;
  if (say && registryField && stored === registryField.defaultLabel) {
    const localized = say(`application.fields.${document.key}`);
    if (localized !== `application.fields.${document.key}`) return localized;
  }
  return stored;
}

/** The rider's own list of their documents. */
export async function listRiderDocuments(riderId: string): Promise<IRiderDocument[]> {
  await connectDB();
  return RiderDocument.find({ riderId }).sort({ key: 1 }).lean<IRiderDocument[]>();
}

/**
 * The rider uploads a renewed document and its new expiry date (module spec
 * §3). It waits for a reviewer; a newer upload replaces one still waiting.
 * The document keeps counting as expired until a reviewer accepts the renewal.
 */
export async function uploadRenewal(params: {
  riderId: string;
  riderName?: string;
  key: string;
  file: unknown;
  expiresOn?: string;
  now?: Date;
}): Promise<IRiderDocument> {
  const now = params.now ?? new Date();
  await connectDB();
  const document = await RiderDocument.findOne({ riderId: params.riderId, key: params.key })
    .select("+renewal.storageKey")
    .lean<IRiderDocument | null>();
  if (!document) throw applicationRefusal("DOCUMENT_NOT_FOUND", "You have no such document.", 404);
  const expiresOn = checkedExpiry({ askExpiry: Boolean(document.current.expiresOn) || document.neededForWork }, params.expiresOn, now);

  let stored;
  try {
    stored = await storePrivateDocument({ userId: params.riderId, file: params.file });
  } catch (error) {
    if (error instanceof RiderUploadError) throw uploadRefusal(error);
    throw error;
  }
  const renewal: IRiderDocumentFile = {
    storageKey: stored.storageKey,
    fileName: stored.fileName,
    mimeType: stored.mimeType,
    size: stored.size,
    ...(expiresOn ? { expiresOn } : {}),
    uploadedAt: now,
  };
  const updated = await RiderDocument.findOneAndUpdate(
    { _id: document._id },
    { $set: { renewal }, $push: { history: { at: now, event: "renewal_uploaded", by: new Types.ObjectId(params.riderId) } } },
    { new: true },
  ).lean<IRiderDocument | null>();
  if (!updated) {
    await removePrivateDocument(stored.storageKey);
    throw new NotFoundError("Document");
  }
  // The renewal it replaces was never accepted: its file is not needed.
  if (document.renewal?.storageKey) await removePrivateDocument(document.renewal.storageKey);

  await notifyTeamOfRenewal({
    riderId: params.riderId,
    riderName: params.riderName ?? "A rider",
    documentId: document._id,
    label: documentLabel(document),
    uploadedAt: now,
  });
  return updated;
}

/**
 * A reviewer accepts or rejects a renewal (module spec §3). Accepting makes the
 * renewed file the document, starts its reminders over and lifts the pause if
 * nothing else needed for work is still expired. Rejecting discards the file
 * and tells the rider why. The renewal the reviewer saw is the one decided.
 */
export async function decideRenewal(params: {
  riderId: string;
  documentId: string;
  accept: boolean;
  note?: string;
  reviewerId: string;
  audit: AuditContext;
  now?: Date;
}): Promise<IRiderDocument> {
  const now = params.now ?? new Date();
  if (!Types.ObjectId.isValid(params.documentId) || !Types.ObjectId.isValid(params.riderId)) throw new NotFoundError("Document");
  await connectDB();
  const document = await RiderDocument.findOne({ _id: params.documentId, riderId: params.riderId })
    .select("+current.storageKey +renewal.storageKey")
    .lean<IRiderDocument | null>();
  if (!document) throw new NotFoundError("Document");
  if (!document.renewal) throw applicationRefusal("RENEWAL_NOT_PENDING", "There is no renewed document waiting for review.");

  const reviewer = new Types.ObjectId(params.reviewerId);
  const note = params.note?.trim() || undefined;
  if (!params.accept && !note) {
    throw validationRefusal({ note: ["Say why the renewal is not accepted."] });
  }
  const sameRenewal = { _id: document._id, "renewal.uploadedAt": document.renewal.uploadedAt };
  const event = {
    at: now,
    event: params.accept ? "renewal_accepted" : "renewal_rejected",
    by: reviewer,
    ...(note ? { note } : {}),
  };
  const updated = await RiderDocument.findOneAndUpdate(
    sameRenewal,
    params.accept
      ? {
          $set: { current: document.renewal, remindedDays: [] },
          $unset: { renewal: 1, expiredNotifiedAt: 1 },
          $push: { history: event },
        }
      : { $unset: { renewal: 1 }, $push: { history: event } },
    { new: true },
  ).lean<IRiderDocument | null>();
  if (!updated) throw applicationRefusal("RENEWAL_NOT_PENDING", "That renewal was already decided.");

  // The file that is no longer wanted: the old document, or the rejected renewal.
  await removePrivateDocument(params.accept ? document.current.storageKey : document.renewal.storageKey);
  if (params.accept) await syncDocumentPause(params.riderId, now);

  await audit(params.audit, {
    action: "STATUS_CHANGE",
    resource: "riderDocument",
    resourceId: String(document._id),
    resourceName: documentLabel(document),
    changes: {
      after: { renewal: params.accept ? "accepted" : "rejected", ...(note ? { note } : {}) },
      summary: `${params.accept ? "Accepted" : "Rejected"} a rider's renewed ${documentLabel(document)}`,
    },
    metadata: { riderId: params.riderId },
  });
  await notifyRiderOfRenewalDecision({
    riderId: params.riderId,
    documentId: document._id,
    label: documentLabel(document),
    accepted: params.accept,
    note,
    decidedAt: now,
  });
  return updated;
}

export interface DocumentSweepResult {
  checked: number;
  reminded: number;
  expired: number;
  paused: number;
  unpaused: number;
}

/**
 * The daily document check (module spec §3, §13). For every document with an
 * expiry date: the rider and the reviewers are reminded on each of the store's
 * reminder days (30 and 7 by default) and once more when it expires; riders
 * with a needed-for-work document expired are paused, and riders whose pause
 * no longer has a reason are freed. Each reminder is claimed with a
 * conditional write first, so a repeated or overlapping run sends nothing twice.
 */
export async function runDocumentSweep(now: Date = new Date()): Promise<DocumentSweepResult> {
  await connectDB();
  const onboarding = await loadOnboardingSettings();
  const reminderDays = onboarding.documentReminderDays; // largest first
  const horizon = addDays(startOfUtcDay(now), reminderDays[0] ?? 0);
  const result: DocumentSweepResult = { checked: 0, reminded: 0, expired: 0, paused: 0, unpaused: 0 };

  const documents = await RiderDocument.find({ "current.expiresOn": { $lte: horizon } })
    .sort({ "current.expiresOn": 1 })
    .limit(5000)
    .lean<IRiderDocument[]>();
  const riders = new Set<string>();
  const activeRiders = new Set(
    (
      await RiderProfile.find({ userId: { $in: [...new Set(documents.map((document) => String(document.riderId)))] }, isActive: true })
        .select("userId")
        .lean<Array<{ userId: unknown }>>()
    ).map((profile) => String(profile.userId)),
  );
  const names = new Map(
    (
      await User.find({ _id: { $in: [...activeRiders] } })
        .select("name")
        .lean<Array<{ _id: unknown; name?: string }>>()
    ).map((user) => [String(user._id), user.name ?? "A rider"]),
  );

  for (const document of documents) {
    const riderId = String(document.riderId);
    if (!activeRiders.has(riderId)) continue;
    result.checked += 1;
    const expiresOn = document.current.expiresOn as Date;
    const left = daysLeft(expiresOn, now);
    const label = documentLabel(document);

    if (isExpired(expiresOn, now)) {
      riders.add(riderId);
      if (document.expiredNotifiedAt) continue;
      const claimed = await RiderDocument.updateOne(
        { _id: document._id, expiredNotifiedAt: { $exists: false } },
        { $set: { expiredNotifiedAt: now }, $push: { history: { at: now, event: "expired" } } },
      );
      if (!claimed.modifiedCount) continue;
      result.expired += 1;
      await notifyRiderOfDocumentExpiry({
        riderId,
        documentId: document._id,
        label,
        expiresOn,
        daysLeft: left,
        expired: true,
        neededForWork: document.neededForWork,
      });
      await notifyTeamOfDocumentExpiry({
        riderId,
        riderName: names.get(riderId) ?? "A rider",
        documentId: document._id,
        label,
        expiresOn,
        expired: true,
        paused: document.neededForWork,
      });
      continue;
    }

    // Not yet expired: each reminder day that has come and not been sent is due.
    const due = reminderDays.filter((day) => left <= day && !(document.remindedDays ?? []).includes(day));
    if (!due.length) continue;
    const reminderDay = Math.min(...due);
    const claimed = await RiderDocument.updateOne(
      { _id: document._id, remindedDays: { $nin: due } },
      { $addToSet: { remindedDays: { $each: due } }, $push: { history: { at: now, event: "reminder", note: `${reminderDay} days` } } },
    );
    if (!claimed.modifiedCount) continue;
    result.reminded += 1;
    await notifyRiderOfDocumentExpiry({
      riderId,
      documentId: document._id,
      label,
      expiresOn,
      daysLeft: left,
      expired: false,
      neededForWork: document.neededForWork,
      reminderDay,
    });
    await notifyTeamOfDocumentExpiry({
      riderId,
      riderName: names.get(riderId) ?? "A rider",
      documentId: document._id,
      label,
      expiresOn,
      expired: false,
      paused: false,
      reminderDay,
    });
  }

  // Pauses follow the documents: everyone with one expired is checked, and so is everyone paused.
  const paused = await RiderProfile.find({ documentsPausedAt: { $exists: true } })
    .select("userId")
    .lean<Array<{ userId: unknown }>>();
  for (const profile of paused) riders.add(String(profile.userId));
  for (const riderId of riders) {
    const outcome = await syncDocumentPause(riderId, now);
    if (outcome.changed) result[outcome.paused ? "paused" : "unpaused"] += 1;
  }
  return result;
}
