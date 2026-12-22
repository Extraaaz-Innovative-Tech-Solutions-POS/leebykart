import { connectDB } from "@/lib/db";
import { resolveMapsConfig } from "@/lib/maps/config";
import { DeliveryJob } from "@/models/delivery-job.model";
import { RiderApplication, type IRiderApplication } from "@/models/rider-application.model";
import { RiderTrack } from "@/models/rider-track.model";
import { RiderUpload } from "@/models/rider-upload.model";
import { getSettings } from "@/models/settings.model";
import { purgeDeliveryChats } from "./chat-retention";
import { addDays } from "./onboarding-settings";
import { PROOF_PHOTO_RETENTION_DAYS } from "./private-files";
import { removeRiderFile } from "./uploads";

/**
 * Deleting what is no longer needed (module spec §20): "deleted after the
 * retention period once they are no longer needed". The files of applications
 * that were rejected or withdrawn once their retention days (Settings → Rider
 * onboarding, 90 by default) are over; proof photos after 90 days; the routes
 * riders took (Settings → Maps, 30 days by default); uploads nobody used; rider chats and their messages 90 days after the chat closed. A record is only marked done once its files are gone, so a file
 * that could not be removed is tried again by the next run.
 */
export interface RetentionResult {
  applications: number;
  proofPhotos: number;
  routes: number;
  unusedUploads: number;
  chats: number;
}

const BATCH = 200;
const UNUSED_UPLOAD_HOURS = 24;

export async function runDeliveryRetention(now: Date = new Date()): Promise<RetentionResult> {
  await connectDB();
  const result: RetentionResult = { applications: 0, proofPhotos: 0, routes: 0, unusedUploads: 0, chats: 0 };

  // ---- applications that came to nothing
  const applications = await RiderApplication.find({ purgeAt: { $lte: now }, filesPurgedAt: { $exists: false } })
    .select("+documents.storageKey documents")
    .limit(BATCH)
    .lean<IRiderApplication[]>();
  for (const application of applications) {
    const removed = await Promise.all((application.documents ?? []).map((document) => removeRiderFile(document.storageKey)));
    if (removed.some((done) => !done)) continue;
    await RiderApplication.updateOne(
      { _id: application._id, filesPurgedAt: { $exists: false } },
      { $set: { filesPurgedAt: now, documents: [] } },
    );
    result.applications += 1;
  }

  // ---- proof photos
  const cutoff = addDays(now, -PROOF_PHOTO_RETENTION_DAYS);
  const jobs = await DeliveryJob.find({ "proof.photoAt": { $lte: cutoff }, "proof.photoKey": { $exists: true } })
    .select("+proof.photoKey")
    .limit(BATCH)
    .lean<Array<{ _id: unknown; proof?: { photoKey?: string } }>>();
  for (const job of jobs) {
    if (job.proof?.photoKey && !(await removeRiderFile(job.proof.photoKey))) continue;
    await DeliveryJob.updateOne({ _id: job._id }, { $unset: { "proof.photoKey": 1 } });
    result.proofPhotos += 1;
  }

  // ---- the routes riders took, after the days the store set (module spec §11)
  const { locationHistoryDays } = resolveMapsConfig((await getSettings()).maps);
  const routes = await RiderTrack.deleteMany({ lastAt: { $lt: addDays(now, -locationHistoryDays) } });
  result.routes = routes.deletedCount ?? 0;

  // ---- uploads the app sent and nothing used
  const unused = await RiderUpload.find({
    usedAt: { $exists: false },
    createdAt: { $lte: new Date(now.getTime() - UNUSED_UPLOAD_HOURS * 60 * 60 * 1000) },
  })
    .select("+storageKey")
    .limit(BATCH)
    .lean<Array<{ _id: unknown; storageKey?: string }>>();
  for (const upload of unused) {
    if (upload.storageKey && !(await removeRiderFile(upload.storageKey))) continue;
    await RiderUpload.deleteOne({ _id: upload._id, usedAt: { $exists: false } });
    result.unusedUploads += 1;
  }

  // ---- rider chats, 90 days after they closed
  result.chats = await purgeDeliveryChats(now);
  return result;
}
