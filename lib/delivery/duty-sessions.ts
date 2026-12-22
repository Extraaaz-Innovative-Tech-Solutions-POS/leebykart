import { audit, createSystemAuditContext } from "@/lib/audit";
import { USER_ROLES } from "@/config/app.config";
import { connectDB } from "@/lib/db";
import {
  RiderDutySession,
  type DutySessionEndReason,
} from "@/models/rider-duty-session.model";

/**
 * Duty sessions (PLAN §6.2 M2b): a record of every stretch a rider was on duty,
 * written at each duty change, so online time can be measured for a minimum
 * guarantee. Both calls are safe to repeat and never throw: a failure to write
 * the record must not stop a rider going on or off duty, so it is logged.
 */

const DUTY_END_SUMMARY: Record<DutySessionEndReason, string> = {
  off_duty: "Went off duty.",
  documents_paused: "Taken off duty: a document needed for work expired.",
  deactivated: "Taken off duty: access was switched off.",
  account_deleted: "Taken off duty: the account was deleted.",
};

/**
 * One audit row per real duty change (PLAN §6.3), about the rider. The rider's
 * own tap is theirs; a pause or a deactivation is the system's. A repeat that
 * changed nothing writes nothing.
 */
async function auditDutyChange(
  riderId: unknown,
  summary: string,
  metadata: Record<string, unknown>,
  byRider: boolean,
): Promise<void> {
  await audit(
    byRider ? { userId: String(riderId), userRole: USER_ROLES.RIDER } : createSystemAuditContext(),
    {
      action: "RIDER_DUTY_CHANGED",
      resource: "rider",
      resourceId: String(riderId),
      subjectUserId: String(riderId),
      changes: { summary },
      metadata: { riderId: String(riderId), ...metadata },
    },
  );
}

/** The rider went on duty. A second call while a session is open keeps the first. */
export async function openDutySession(riderId: unknown, now: Date = new Date()): Promise<void> {
  try {
    await connectDB();
    const result = await RiderDutySession.updateOne(
      { riderId, open: true },
      { $setOnInsert: { startedAt: now } },
      { upsert: true },
    );
    if (result.upsertedCount) {
      await auditDutyChange(riderId, "Went on duty.", { onDuty: true }, true);
    }
  } catch (error) {
    // Two taps started the shift together: the other one's session stands.
    if ((error as { code?: unknown })?.code === 11000) return;
    console.error("Could not open a rider's duty session", riderId, error);
  }
}

/** The rider's open session ends, for the reason given. No open session is not an error. */
export async function closeDutySession(
  riderId: unknown,
  reason: DutySessionEndReason,
  now: Date = new Date(),
): Promise<void> {
  try {
    await connectDB();
    const result = await RiderDutySession.updateMany(
      { riderId, open: true },
      { $set: { endedAt: now, endReason: reason }, $unset: { open: 1 } },
    );
    if (result.modifiedCount) {
      await auditDutyChange(riderId, DUTY_END_SUMMARY[reason], { onDuty: false, reason }, reason === "off_duty");
    }
  } catch (error) {
    console.error("Could not close a rider's duty session", riderId, error);
  }
}
