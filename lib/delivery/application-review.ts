import { Types } from "mongoose";
import { USER_ACCOUNT_STATUS, USER_ROLES } from "@/config/app.config";
import { ApiError, NotFoundError } from "@/lib/api/errors";
import { audit, type AuditContext } from "@/lib/audit";
import { connectDB } from "@/lib/db";
import {
  RIDER_TRANSACTIONS_UNAVAILABLE_REASON,
  TransactionsUnavailableError,
  runRiderTransaction,
} from "@/lib/db-transaction";
import {
  DECIDABLE_APPLICATION_STATUSES,
  DOCUMENT_REVIEW,
  RIDER_APPLICATION_STATUS,
  RiderApplication,
  type IReviewNote,
  type IReviewRound,
  type IRiderApplication,
} from "@/models/rider-application.model";
import { RiderDocument } from "@/models/rider-document.model";
import { RiderProfile, RIDER_VEHICLE_TYPE, type IRiderPayoutAccount } from "@/models/rider-profile.model";
import { getSettings } from "@/models/settings.model";
import { User } from "@/models/user.model";
import { answerFieldsOf, documentFieldsOf } from "./application-form";
import { loadApplicationForm, type LoadedApplicationForm } from "./application-form-data";
import { applicationRefusal, validationRefusal } from "./application";
import {
  notifyApplicationChanges,
  notifyApplicationDecision,
} from "./onboarding-notify";
import { addDays, loadOnboardingSettings } from "./onboarding-settings";
import { syncDocumentPause } from "./rider-documents";

/**
 * What reviewers do with an application (module spec §3): take it for review,
 * then approve, reject, or send it back with the fields and documents to fix.
 * One decision per round: every state change is a conditional write on the
 * state the reviewer saw, so when two reviewers decide at once the second is
 * told it was already decided. Approval makes the rider in one transaction.
 */

const alreadyDecided = (status?: string) =>
  applicationRefusal(
    "ALREADY_DECIDED",
    status === RIDER_APPLICATION_STATUS.WITHDRAWN
      ? "The applicant withdrew this application."
      : "This application has already been decided.",
  );

const ObjectId = (value: unknown) => new Types.ObjectId(String(value));

/** Approving needs a transaction: say how to get one, not why pre-order stock cannot be allocated. */
function refuseWithoutTransactions(error: unknown): never {
  if (error instanceof TransactionsUnavailableError) {
    throw new ApiError(RIDER_TRANSACTIONS_UNAVAILABLE_REASON, 503, "TRANSACTIONS_UNAVAILABLE");
  }
  throw error;
}

/** The application, with its documents' storage keys (which only the server ever reads). */
async function loadApplication(applicationId: string): Promise<IRiderApplication> {
  if (!Types.ObjectId.isValid(applicationId)) throw new NotFoundError("Application");
  await connectDB();
  const application = await RiderApplication.findById(applicationId)
    .select("+documents.storageKey")
    .lean<IRiderApplication | null>();
  if (!application) throw new NotFoundError("Application");
  return application;
}

/**
 * Takes an application for review, so nobody else decides it while this
 * reviewer looks (module spec §3). Taking it again is fine; another reviewer's
 * is refused unless `takeOver` says to take it from them.
 */
export async function takeApplicationForReview(params: {
  applicationId: string;
  reviewerId: string;
  takeOver?: boolean;
  audit: AuditContext;
  now?: Date;
}): Promise<IRiderApplication> {
  const now = params.now ?? new Date();
  const reviewer = ObjectId(params.reviewerId);
  const current = await loadApplication(params.applicationId);

  const take = async (from: Record<string, unknown>) =>
    RiderApplication.findOneAndUpdate(
      { _id: current._id, open: true, ...from },
      { $set: { status: RIDER_APPLICATION_STATUS.IN_REVIEW, review: { by: reviewer, at: now } } },
      { new: true },
    ).lean<IRiderApplication | null>();

  let taken: IRiderApplication | null = null;
  if (current.status === RIDER_APPLICATION_STATUS.SUBMITTED) {
    taken = await take({ status: RIDER_APPLICATION_STATUS.SUBMITTED });
  } else if (current.status === RIDER_APPLICATION_STATUS.IN_REVIEW) {
    if (String(current.review?.by) === params.reviewerId) return current;
    if (!params.takeOver) {
      throw applicationRefusal("ALREADY_TAKEN", "Another reviewer is looking at this application.");
    }
    taken = await take({ status: RIDER_APPLICATION_STATUS.IN_REVIEW, "review.by": current.review?.by });
  } else if (current.open) {
    throw applicationRefusal("APPLICATION_NOT_SUBMITTED", "The applicant has not submitted this application yet.");
  } else {
    throw alreadyDecided(current.status);
  }
  if (!taken) {
    // Someone moved it between the read and the write: say what it is now.
    const latest = await loadApplication(params.applicationId);
    if (latest.status === RIDER_APPLICATION_STATUS.IN_REVIEW) {
      throw applicationRefusal("ALREADY_TAKEN", "Another reviewer is looking at this application.");
    }
    throw alreadyDecided(latest.status);
  }
  await audit(params.audit, {
    action: "STATUS_CHANGE",
    resource: "riderApplication",
    resourceId: String(taken._id),
    changes: { after: { status: "in_review" }, summary: "Took a rider application for review" },
    metadata: { applicantId: String(taken.userId) },
  });
  return taken;
}

export interface ChangeRequest {
  key: string;
  note: string;
}

export type ReviewDecision =
  | {
      type: "approve";
      branchIds: string[];
      zoneIds: string[];
      payPlanId?: string;
      maxActiveJobs?: number;
      cashLimit?: number;
      note?: string;
    }
  | { type: "changes_needed"; fields: ChangeRequest[]; documents: ChangeRequest[]; note?: string }
  | { type: "reject"; reason: string };

const cleanNotes = (notes: ChangeRequest[], allowed: Set<string>, name: "fields" | "documents", errors: Record<string, string[]>): IReviewNote[] => {
  const out: IReviewNote[] = [];
  for (const entry of notes) {
    const key = String(entry.key ?? "").trim();
    const note = String(entry.note ?? "").trim();
    if (!allowed.has(key)) {
      errors[name] = [...(errors[name] ?? []), `"${key}" is not ${name === "fields" ? "a question" : "a document"} on the form.`];
    } else if (!note) {
      errors[name] = [...(errors[name] ?? []), `Say what to fix for "${key}".`];
    } else if (!out.some((existing) => existing.key === key)) {
      out.push({ key, note: note.slice(0, 1000) });
    }
  }
  return out;
};

/** What an approval needs to be sure of before it makes a rider: the choices are the store's own. */
async function checkApproval(
  decision: Extract<ReviewDecision, { type: "approve" }>,
  form: LoadedApplicationForm,
) {
  const settings = await getSettings();
  const errors: Record<string, string[]> = {};
  const branches = new Set(form.branches.map((branch) => branch.id));
  const zones = new Set((settings.delivery?.zones ?? []).map((zone) => zone.id));
  if (decision.branchIds.some((id) => !branches.has(id))) errors.branchIds = ["Choose from the store's branches."];
  if (decision.zoneIds.some((id) => !zones.has(id))) errors.zoneIds = ["Choose from the store's delivery zones."];
  if (decision.payPlanId && !(settings.riderPay?.plans ?? []).some((plan) => plan.id === decision.payPlanId)) {
    errors.payPlanId = ["Choose one of the store's pay plans."];
  }
  if (
    decision.maxActiveJobs !== undefined &&
    (!Number.isInteger(decision.maxActiveJobs) || decision.maxActiveJobs < 1 || decision.maxActiveJobs > 50)
  ) {
    errors.maxActiveJobs = ["Enter a whole number from 1 to 50."];
  }
  if (decision.cashLimit !== undefined && (!Number.isFinite(decision.cashLimit) || decision.cashLimit < 0)) {
    errors.cashLimit = ["Enter zero (no limit) or more."];
  }
  if (Object.keys(errors).length) throw validationRefusal(errors);
}

const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value.trim() : undefined);

export interface DecidedApplication {
  application: IRiderApplication;
  /** Set on approval: the new rider's user id. */
  riderId?: string;
}

/**
 * Decides an application: approve (the applicant becomes a rider), send it back
 * for changes, or reject it (module spec §3). The reviewer must have taken it.
 * The state the reviewer saw is what the write is conditional on, so a second
 * decision on the same round is refused with `ALREADY_DECIDED`.
 */
export async function decideApplication(params: {
  applicationId: string;
  reviewerId: string;
  decision: ReviewDecision;
  audit: AuditContext;
  now?: Date;
}): Promise<DecidedApplication> {
  const now = params.now ?? new Date();
  const reviewer = ObjectId(params.reviewerId);
  const current = await loadApplication(params.applicationId);

  if (current.status === RIDER_APPLICATION_STATUS.SUBMITTED) {
    throw applicationRefusal("APPLICATION_NOT_TAKEN", "Take the application for review before deciding it.");
  }
  if (!DECIDABLE_APPLICATION_STATUSES.includes(current.status) || !current.open) throw alreadyDecided(current.status);
  if (String(current.review?.by) !== params.reviewerId) {
    throw applicationRefusal("ALREADY_TAKEN", "Another reviewer is looking at this application.");
  }

  const form = await loadApplicationForm();
  const onboarding = await loadOnboardingSettings();
  const round = current.rounds.length + 1;
  const guard = { _id: current._id, open: true, status: RIDER_APPLICATION_STATUS.IN_REVIEW, "review.by": reviewer };

  // ---- changes needed
  if (params.decision.type === "changes_needed") {
    const errors: Record<string, string[]> = {};
    const fields = cleanNotes(
      params.decision.fields,
      new Set(answerFieldsOf(form.steps).map((field) => field.key)),
      "fields",
      errors,
    );
    const documents = cleanNotes(
      params.decision.documents,
      new Set(documentFieldsOf(form.steps).map((field) => field.key)),
      "documents",
      errors,
    );
    const note = text(params.decision.note)?.slice(0, 2000);
    if (!fields.length && !documents.length && !note && !Object.keys(errors).length) {
      errors.fields = ["Mark what to fix, or leave a note."];
    }
    if (Object.keys(errors).length) throw validationRefusal(errors);

    // The documents marked get another look; every other one is accepted as it is.
    const set: Record<string, unknown> = {
      status: RIDER_APPLICATION_STATUS.CHANGES_NEEDED,
      changes: { fields, documents, ...(note ? { note } : {}), requestedAt: now },
      "documents.$[ok].review": DOCUMENT_REVIEW.ACCEPTED,
    };
    const arrayFilters: Array<Record<string, unknown>> = [{ "ok.key": { $nin: documents.map((entry) => entry.key) } }];
    documents.forEach((entry, index) => {
      set[`documents.$[f${index}].review`] = DOCUMENT_REVIEW.CHANGES;
      set[`documents.$[f${index}].reviewNote`] = entry.note;
      arrayFilters.push({ [`f${index}.key`]: entry.key });
    });
    const entry: IReviewRound = { number: round, decision: "changes_needed", at: now, by: reviewer, fields, documents, ...(note ? { note } : {}) };
    const updated = await RiderApplication.findOneAndUpdate(
      guard,
      { $set: set, $push: { rounds: entry }, $unset: { review: 1 } },
      { new: true, arrayFilters },
    ).lean<IRiderApplication | null>();
    if (!updated) throw alreadyDecided((await loadApplication(params.applicationId)).status);

    const labelOf = new Map(form.steps.flatMap((step) => step.fields).map((field) => [field.key, field.label ?? field.defaultLabel]));
    await audit(params.audit, {
      action: "STATUS_CHANGE",
      resource: "riderApplication",
      resourceId: String(updated._id),
      changes: { after: { status: "changes_needed", round }, summary: `Asked a rider applicant for changes (round ${round})` },
      metadata: { applicantId: String(updated.userId), fields: fields.map((f) => f.key), documents: documents.map((d) => d.key) },
    });
    await notifyApplicationChanges({
      applicationId: updated._id,
      userId: String(updated.userId),
      locale: updated.locale,
      round,
      items: [...fields, ...documents].map((entry) => labelOf.get(entry.key) ?? entry.key),
      note,
    });
    return { application: updated };
  }

  // ---- reject
  if (params.decision.type === "reject") {
    const reason = text(params.decision.reason);
    if (!reason || reason.length < 3) throw validationRefusal({ reason: ["Say why the application is rejected."] });
    const reapplyAt = addDays(now, onboarding.reapplyAfterDays);
    const entry: IReviewRound = { number: round, decision: "rejected", at: now, by: reviewer, fields: [], documents: [], reason: reason.slice(0, 2000) };
    const updated = await RiderApplication.findOneAndUpdate(
      guard,
      {
        $set: {
          status: RIDER_APPLICATION_STATUS.REJECTED,
          open: false,
          decidedAt: now,
          reapplyAt,
          purgeAt: addDays(now, onboarding.documentRetentionDays),
          decision: { decision: "rejected", by: reviewer, at: now, reason: entry.reason },
        },
        $push: { rounds: entry },
        $unset: { review: 1, changes: 1 },
      },
      { new: true },
    ).lean<IRiderApplication | null>();
    if (!updated) throw alreadyDecided((await loadApplication(params.applicationId)).status);

    await audit(params.audit, {
      action: "REJECTION",
      resource: "riderApplication",
      resourceId: String(updated._id),
      changes: { after: { status: "rejected", reason: entry.reason }, summary: "Rejected a rider application" },
      metadata: { applicantId: String(updated.userId) },
    });
    const account = await User.findById(updated.userId).select("name").lean<{ name?: string } | null>();
    await notifyApplicationDecision({
      applicationId: updated._id,
      userId: String(updated.userId),
      name: account?.name ?? "",
      locale: updated.locale,
      decision: "rejected",
      reason: entry.reason,
      reapplyAt: onboarding.reapplyAfterDays > 0 ? reapplyAt : null,
    });
    return { application: updated };
  }

  // ---- approve
  const approval = params.decision;
  await checkApproval(approval, form);
  const labelOf = new Map(documentFieldsOf(form.steps).map((field) => [field.key, field.label ?? field.defaultLabel]));
  const answers = current.answers ?? {};
  const answer = (key: string) => text(answers[key]);

  if (await RiderProfile.exists({ userId: current.userId })) {
    throw applicationRefusal("ALREADY_A_RIDER", "This person is already a rider.");
  }
  const entry: IReviewRound = {
    number: round,
    decision: "approved",
    at: now,
    by: reviewer,
    fields: [],
    documents: [],
    ...(text(approval.note) ? { note: text(approval.note) } : {}),
  };
  const vehicleType = Object.values(RIDER_VEHICLE_TYPE).find((type) => type === answer("vehicleType"));
  const payoutAccount: IRiderPayoutAccount = {
    method: answer("payoutMethod"),
    accountName: answer("payoutAccountName"),
    accountNumber: answer("payoutAccountNumber"),
  };
  const hasPayoutAccount = Boolean(payoutAccount.method || payoutAccount.accountName || payoutAccount.accountNumber);
  const approved = await runRiderTransaction("Approve rider application", async (session) => {
    const decided = await RiderApplication.findOneAndUpdate(
      guard,
      {
        $set: {
          status: RIDER_APPLICATION_STATUS.APPROVED,
          open: false,
          decidedAt: now,
          decision: {
            decision: "approved",
            by: reviewer,
            at: now,
            branchIds: approval.branchIds,
            zoneIds: approval.zoneIds,
            ...(approval.payPlanId ? { payPlanId: approval.payPlanId } : {}),
            ...(approval.maxActiveJobs !== undefined ? { maxActiveJobs: approval.maxActiveJobs } : {}),
            ...(approval.cashLimit !== undefined ? { cashLimit: approval.cashLimit } : {}),
          },
          "documents.$[].review": DOCUMENT_REVIEW.ACCEPTED,
        },
        $push: { rounds: entry },
        $unset: { review: 1, changes: 1 },
      },
      { new: true, session },
    ).lean<IRiderApplication | null>();
    if (!decided) throw alreadyDecided();

    // The applicant becomes a rider, if they are still an ordinary, active account.
    const phone = answer("phone");
    const user = await User.findOneAndUpdate(
      { _id: decided.userId, role: USER_ROLES.CUSTOMER, status: USER_ACCOUNT_STATUS.ACTIVE },
      { $set: { role: USER_ROLES.RIDER, roles: [USER_ROLES.RIDER] } },
      { new: true, session },
    )
      .select("phone")
      .lean<{ phone?: string } | null>();
    if (!user) throw applicationRefusal("NOT_ELIGIBLE", "This account can no longer become a rider.", 403);
    if (phone && !user.phone) await User.updateOne({ _id: decided.userId }, { $set: { phone } }, { session });

    await RiderProfile.create(
      [
        {
          userId: decided.userId,
          ...(vehicleType ? { vehicleType } : {}),
          ...(answer("numberPlate") ? { numberPlate: answer("numberPlate") } : {}),
          locationIds: approval.branchIds,
          zoneIds: approval.zoneIds,
          ...(approval.maxActiveJobs !== undefined ? { maxActiveJobs: approval.maxActiveJobs } : {}),
          ...(approval.payPlanId ? { payPlanId: approval.payPlanId } : {}),
          ...(approval.cashLimit !== undefined ? { cashLimit: approval.cashLimit } : {}),
          ...(hasPayoutAccount ? { payoutAccount } : {}),
          isActive: true,
          onDuty: false,
          assignedBy: reviewer,
        },
      ],
      { session },
    );
    if (current.documents.length) {
      await RiderDocument.insertMany(
        current.documents.map((document) => ({
          riderId: decided.userId,
          key: document.key,
          label: labelOf.get(document.key) ?? document.key,
          current: {
            storageKey: document.storageKey,
            fileName: document.fileName,
            mimeType: document.mimeType,
            size: document.size,
            ...(document.expiresOn ? { expiresOn: document.expiresOn } : {}),
            uploadedAt: document.uploadedAt,
          },
          neededForWork: document.neededForWork,
          remindedDays: [],
          history: [{ at: now, event: "added", by: reviewer }],
        })),
        { session },
      );
    }
    return decided;
  }).catch(refuseWithoutTransactions);

  await syncDocumentPause(String(approved.userId)).catch((error) =>
    console.error("Could not settle a new rider's document pause", approved.userId, error),
  );
  await audit(params.audit, {
    action: "APPROVAL",
    resource: "riderApplication",
    resourceId: String(approved._id),
    changes: { after: { status: "approved", branchIds: approval.branchIds, zoneIds: approval.zoneIds, payPlanId: approval.payPlanId }, summary: "Approved a rider application" },
    metadata: { applicantId: String(approved.userId) },
  });
  const account = await User.findById(approved.userId).select("name").lean<{ name?: string } | null>();
  await notifyApplicationDecision({
    applicationId: approved._id,
    userId: String(approved.userId),
    name: account?.name ?? "",
    locale: approved.locale,
    decision: "approved",
  });
  return { application: approved, riderId: String(approved.userId) };
}
