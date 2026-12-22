import { Types } from "mongoose";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { NotFoundError, ValidationError } from "@/lib/api/errors";
import { audit, createAuditContext } from "@/lib/audit";
import { connectDB } from "@/lib/db";
import { RiderProfile } from "@/models/rider-profile.model";
import { DUTY_SESSION_END_REASON } from "@/models/rider-duty-session.model";
import { closeDutySession } from "@/lib/delivery/duty-sessions";
import { clearRiderPresence } from "@/lib/delivery/tracking";
import { getRiderWallet } from "@/lib/delivery/wallet";

export const GET = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:riders:get" } },
  async ({ params }) => {
    const { id } = params;
    if (!Types.ObjectId.isValid(id)) throw new NotFoundError("Rider");
    await connectDB();
    const [profile, wallet] = await Promise.all([
      RiderProfile.findOne({ userId: id }).populate("user", "name email image status").lean(),
      getRiderWallet(id),
    ]);
    if (!profile) throw new NotFoundError("Rider");
    return successResponse({ rider: profile, wallet });
  },
);

const EDITABLE_FIELDS = [
  "vehicleType",
  "numberPlate",
  "locationIds",
  "zoneIds",
  "maxActiveJobs",
  "payPlanId",
  "cashLimit",
  "isActive",
] as const;

/** Fields that may be sent as `null` to clear them (the store's value applies again). */
const CLEARABLE_FIELDS = ["minimumBalance", "payoutOverride"] as const;

const PAYOUT_FREQUENCIES = ["off", "weekly", "biweekly", "monthly"];

/** A payout override from the request body: only the three known keys, each checked. */
function parsePayoutOverride(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ValidationError("The payout override must be an object.");
  }
  const input = value as Record<string, unknown>;
  const override: Record<string, unknown> = {};
  if (input.hold !== undefined) {
    if (typeof input.hold !== "boolean") throw new ValidationError("Hold must be true or false.");
    override.hold = input.hold;
  }
  if (input.minimum !== undefined) {
    if (typeof input.minimum !== "number" || !Number.isFinite(input.minimum) || input.minimum < 0) {
      throw new ValidationError("The payout minimum must be zero or more.");
    }
    override.minimum = input.minimum;
  }
  if (input.frequency !== undefined) {
    if (typeof input.frequency !== "string" || !PAYOUT_FREQUENCIES.includes(input.frequency)) {
      throw new ValidationError("The payout frequency must be off, weekly, biweekly or monthly.");
    }
    override.frequency = input.frequency;
  }
  return override;
}

/** The value of one profile field as the audit shows it: plain data, `null` when unset. */
function audited(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  return JSON.parse(JSON.stringify(value));
}

export const PUT = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:riders:update" }, demo: "block-mutations" },
  async ({ request, params, session }) => {
    const { id } = params;
    if (!Types.ObjectId.isValid(id)) throw new NotFoundError("Rider");
    const body = await request.json().catch(() => ({}));

    const update: Record<string, unknown> = {};
    const unset: Record<string, 1> = {};
    for (const field of EDITABLE_FIELDS) {
      if (body[field] !== undefined) update[field] = body[field];
    }
    if (body.minimumBalance !== undefined) {
      if (body.minimumBalance === null) unset.minimumBalance = 1;
      else if (typeof body.minimumBalance !== "number" || !Number.isFinite(body.minimumBalance)) {
        throw new ValidationError("The minimum balance must be a number.");
      } else update.minimumBalance = body.minimumBalance;
    }
    if (body.payoutOverride !== undefined) {
      if (body.payoutOverride === null) unset.payoutOverride = 1;
      else update.payoutOverride = parsePayoutOverride(body.payoutOverride);
    }
    if (Object.keys(update).length === 0 && Object.keys(unset).length === 0) {
      throw new ValidationError("Nothing to update.");
    }
    // Switching access off ends the shift with it, so the duty record and the flag agree.
    const deactivating = update.isActive === false;
    if (deactivating) update.onDuty = false;

    await connectDB();
    const before = await RiderProfile.findOne({ userId: id }).lean<Record<string, unknown> | null>();
    if (!before) throw new NotFoundError("Rider");
    const profile = await RiderProfile.findOneAndUpdate(
      { userId: id },
      {
        ...(Object.keys(update).length ? { $set: update } : {}),
        ...(Object.keys(unset).length ? { $unset: unset } : {}),
      },
      { new: true, runValidators: true },
    ).populate("user", "name email image status");
    if (!profile) throw new NotFoundError("Rider");

    if (deactivating) {
      await closeDutySession(id, DUTY_SESSION_END_REASON.DEACTIVATED);
      await clearRiderPresence(id);
    }

    // Field-level audit: only what the request named, and only what changed.
    const after = profile.toObject() as Record<string, unknown>;
    const named = [
      ...EDITABLE_FIELDS.filter((field) => body[field] !== undefined),
      ...CLEARABLE_FIELDS.filter((field) => body[field] !== undefined),
    ] as string[];
    const fields = named.filter(
      (field) => JSON.stringify(audited(before[field])) !== JSON.stringify(audited(after[field])),
    );
    if (fields.length) {
      await audit(createAuditContext(request, session), {
        action: "RIDER_PROFILE_UPDATED",
        resource: "rider",
        resourceId: id,
        resourceName: (profile.user as { name?: string } | undefined)?.name,
        changes: {
          before: Object.fromEntries(fields.map((field) => [field, audited(before[field])])),
          after: Object.fromEntries(fields.map((field) => [field, audited(after[field])])),
          fields,
          summary: `Updated rider profile fields: ${fields.join(", ")}`,
        },
        // Read by the audit's `subjectUserId` once the audit seam carries it.
        metadata: { riderId: id },
      });
    }
    return successResponse(profile.toObject());
  },
);
