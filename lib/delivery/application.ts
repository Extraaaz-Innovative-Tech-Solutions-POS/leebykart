import { Types } from "mongoose";
import { USER_ROLES } from "@/config/app.config";
import { ApiError, AuthorizationError, ConflictError, NotFoundError, ValidationError } from "@/lib/api/errors";
import { connectDB } from "@/lib/db";
import {
  DOCUMENT_REVIEW,
  EDITABLE_APPLICATION_STATUSES,
  OPEN_APPLICATION_STATUSES,
  RIDER_APPLICATION_STATUS,
  RiderApplication,
  type IApplicationDocument,
  type IRiderApplication,
  type RiderApplicationSource,
} from "@/models/rider-application.model";
import type { IRiderInvite } from "@/models/rider-invite.model";
import type { IRiderOnboardingSettings } from "@/models/settings.model";
import { User } from "@/models/user.model";
import {
  cleanAnswers,
  documentFieldsOf,
  incompleteFields,
  parseDateOnly,
  startOfUtcDay,
  type FormFieldSpec,
} from "./application-form";
import { loadApplicationForm, type LoadedApplicationForm } from "./application-form-data";
import { checkInvite, claimInvite, inviteRefusal, linkInviteToApplication, releaseInvite } from "./invites";
import { notifyApplicationReceived } from "./onboarding-notify";
import { addDays, loadOnboardingSettings } from "./onboarding-settings";
import { RiderUploadError, removePrivateDocument, storePrivateDocument } from "./uploads";

/**
 * A person's application to become a rider (module spec §3): starting one,
 * saving it as they go, attaching documents, submitting it and withdrawing
 * it. What reviewers do with it is in application-review.ts. Every change is a
 * conditional write on the application's state, so two requests (a retry, two
 * devices) cannot both win.
 *
 *   draft -> submitted -> in_review -> approved | rejected | changes_needed
 *   changes_needed -> submitted (resubmitted)
 *   any open state -> withdrawn
 */

export type CannotApplyReason =
  | "APPLICATIONS_CLOSED"
  | "DOOR_CLOSED"
  | "NOT_ELIGIBLE"
  | "ALREADY_A_RIDER"
  | "REAPPLY_LATER";

const REFUSALS: Record<CannotApplyReason, { status: number; message: string }> = {
  APPLICATIONS_CLOSED: { status: 409, message: "The store is not taking rider applications right now." },
  DOOR_CLOSED: { status: 409, message: "The store is not taking rider applications this way right now." },
  NOT_ELIGIBLE: { status: 403, message: "Team, seller and administrator accounts cannot apply to be riders." },
  ALREADY_A_RIDER: { status: 409, message: "You are already a rider." },
  REAPPLY_LATER: { status: 409, message: "You can apply again once the waiting period after the last decision is over." },
};

/** An error that carries a reason the app can act on, in the status that fits it. */
export function applicationRefusal(reason: string, message: string, status = 409): ApiError {
  if (status === 409) return new ConflictError(message, { reason });
  if (status === 404) {
    const error = new NotFoundError("Application");
    error.details = { reason };
    return error;
  }
  const error = status === 403 ? new AuthorizationError(message) : new ApiError(message, status);
  error.details = { reason };
  return error;
}

const refusalFor = (reason: CannotApplyReason) => applicationRefusal(reason, REFUSALS[reason].message, REFUSALS[reason].status);
const locked = () =>
  applicationRefusal("APPLICATION_LOCKED", "Your application is with our team, so it cannot be changed now.");

export function validationRefusal(errors: Record<string, string[]>, reason?: string): ValidationError {
  const error = new ValidationError(errors);
  if (reason) error.details = { reason };
  return error;
}

/** A failed upload as the API answers it: the reason, and the status that fits. */
export function uploadRefusal(error: RiderUploadError): ApiError {
  if (error.reason === "UPLOAD_TOO_LARGE") {
    const refusal = new ApiError(error.message, 413);
    refusal.details = { reason: error.reason };
    return refusal;
  }
  if (error.reason === "UPLOAD_NOT_AVAILABLE") {
    const refusal = new ApiError(error.message, 503, "SERVICE_UNAVAILABLE");
    refusal.details = { reason: error.reason };
    return refusal;
  }
  return validationRefusal({ file: [error.message] }, error.reason);
}

export interface ApplicantAccount {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: string;
}

export async function loadApplicantAccount(userId: string): Promise<ApplicantAccount> {
  await connectDB();
  const user = await User.findById(userId)
    .select("name email phone role")
    .lean<{ _id: unknown; name: string; email: string; phone?: string; role?: string } | null>();
  if (!user) throw new AuthorizationError();
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    ...(user.phone ? { phone: user.phone } : {}),
    role: user.role ?? USER_ROLES.CUSTOMER,
  };
}

export interface Standing {
  /** Their open application, else the latest one that ended. */
  application: IRiderApplication | null;
  canApply: boolean;
  cannotApplyBecause?: CannotApplyReason;
  reapplyAt?: Date;
}

/**
 * Where a person stands (module spec §3): whether they can start an
 * application or carry the one they have on, and if not, why. A rider is a
 * rider; staff, seller and administrator accounts cannot apply; a person has
 * one open application at a time; a rejected applicant waits; the store can
 * switch applications off, or any one way in.
 */
export function computeStanding(input: {
  role: string;
  open: IRiderApplication | null;
  latest: IRiderApplication | null;
  onboarding: IRiderOnboardingSettings;
  source: RiderApplicationSource;
  now: Date;
}): Standing {
  const { role, open, latest, onboarding, source, now } = input;
  const application = open ?? latest;
  if (role === USER_ROLES.RIDER) return { application, canApply: false, cannotApplyBecause: "ALREADY_A_RIDER" };
  if (role !== USER_ROLES.CUSTOMER) return { application, canApply: false, cannotApplyBecause: "NOT_ELIGIBLE" };
  if (open) {
    // An application the store has already taken in is carried on whatever
    // the switches say; a draft is not submitted into a closed door.
    if (open.status === RIDER_APPLICATION_STATUS.DRAFT && !onboarding.enabled) {
      return { application, canApply: false, cannotApplyBecause: "APPLICATIONS_CLOSED" };
    }
    return { application, canApply: true };
  }
  if (latest?.status === RIDER_APPLICATION_STATUS.REJECTED && latest.reapplyAt && latest.reapplyAt.getTime() > now.getTime()) {
    return { application, canApply: false, cannotApplyBecause: "REAPPLY_LATER", reapplyAt: latest.reapplyAt };
  }
  if (!onboarding.enabled) return { application, canApply: false, cannotApplyBecause: "APPLICATIONS_CLOSED" };
  if (!onboarding.sources[source]) return { application, canApply: false, cannotApplyBecause: "DOOR_CLOSED" };
  return { application, canApply: true };
}

async function readApplications(userId: string) {
  const open = await RiderApplication.findOne({ userId, open: true }).lean<IRiderApplication | null>();
  const latest =
    open ?? (await RiderApplication.findOne({ userId }).sort({ createdAt: -1 }).lean<IRiderApplication | null>());
  return { open, latest };
}

export async function readStanding(
  account: ApplicantAccount,
  source: RiderApplicationSource,
  now: Date = new Date(),
): Promise<Standing> {
  await connectDB();
  const [onboarding, { open, latest }] = await Promise.all([loadOnboardingSettings(), readApplications(account.id)]);
  return computeStanding({ role: account.role, open, latest, onboarding, source, now });
}

const isDuplicateKey = (error: unknown) => (error as { code?: number } | null)?.code === 11000;

/**
 * The application a request works on: their open one, or a new draft when
 * they have none and may start one. An invitation's token starts it as an
 * invitation (the account's email must be the invited one) and is used up.
 */
async function currentOrNew(params: {
  account: ApplicantAccount;
  source: RiderApplicationSource;
  locale?: string;
  inviteToken?: string;
  now: Date;
}): Promise<IRiderApplication> {
  const { account, now } = params;
  await connectDB();
  const [onboarding, { open, latest }] = await Promise.all([loadOnboardingSettings(), readApplications(account.id)]);
  const source: RiderApplicationSource = open ? open.source : params.inviteToken ? "invite" : params.source;
  const standing = computeStanding({ role: account.role, open, latest, onboarding, source, now });
  if (!standing.canApply) throw refusalFor(standing.cannotApplyBecause ?? "NOT_ELIGIBLE");
  if (open) return open;

  let invite: IRiderInvite | null = null;
  if (params.inviteToken) invite = await claimInvite({ token: params.inviteToken, accountEmail: account.email, now });
  try {
    const created = await RiderApplication.create({
      userId: account.id,
      source,
      ...(invite ? { inviteId: invite._id } : {}),
      status: RIDER_APPLICATION_STATUS.DRAFT,
      open: true,
      answers: {},
      documents: [],
      rounds: [],
      ...(params.locale ? { locale: params.locale } : {}),
    });
    if (invite) await linkInviteToApplication(invite._id, created._id);
    return created.toObject() as IRiderApplication;
  } catch (error) {
    if (invite) await releaseInvite(invite._id);
    if (isDuplicateKey(error)) {
      // Another request of this person's started it first.
      const existing = await RiderApplication.findOne({ userId: account.id, open: true }).lean<IRiderApplication | null>();
      if (existing) return existing;
    }
    throw error;
  }
}

/**
 * Saves answers as a draft — the first save starts the application. Only the
 * answers sent change; a blank one clears. Nothing is saved if any answer is
 * wrong. Allowed while it is a draft or sent back for changes.
 */
export async function saveApplication(params: {
  account: ApplicantAccount;
  source: RiderApplicationSource;
  locale?: string;
  answers: Record<string, unknown>;
  inviteToken?: string;
  now?: Date;
}): Promise<IRiderApplication> {
  const now = params.now ?? new Date();
  const form = await loadApplicationForm();
  const cleaned = cleanAnswers(form.steps, params.answers, form.options, now);
  if (Object.keys(cleaned.errors).length) throw validationRefusal(cleaned.errors);

  const application = await currentOrNew({ ...params, now });
  if (!EDITABLE_APPLICATION_STATUSES.includes(application.status)) throw locked();

  const set: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(cleaned.answers)) set[`answers.${key}`] = value;
  if (params.locale) set.locale = params.locale;
  const unset: Record<string, 1> = {};
  for (const key of cleaned.cleared) unset[`answers.${key}`] = 1;
  if (!Object.keys(set).length && !Object.keys(unset).length) return application;

  const updated = await RiderApplication.findOneAndUpdate(
    { _id: application._id, open: true, status: { $in: EDITABLE_APPLICATION_STATUSES } },
    { ...(Object.keys(set).length ? { $set: set } : {}), ...(Object.keys(unset).length ? { $unset: unset } : {}) },
    { new: true },
  ).lean<IRiderApplication | null>();
  if (!updated) throw locked();
  return updated;
}

/** The date a document runs out, as the field asks for it. */
export function checkedExpiry(field: Pick<FormFieldSpec, "askExpiry">, raw: string | undefined, now: Date): Date | undefined {
  if (!field.askExpiry) return undefined;
  if (!raw?.trim()) throw validationRefusal({ expiresOn: ["Enter the date this document expires."] }, "EXPIRY_REQUIRED");
  const date = parseDateOnly(raw);
  if (!date) throw validationRefusal({ expiresOn: ["Enter the date as YYYY-MM-DD."] }, "EXPIRY_REQUIRED");
  if (date.getTime() <= startOfUtcDay(now).getTime()) {
    throw validationRefusal({ expiresOn: ["Enter a date in the future."] }, "EXPIRY_NOT_IN_FUTURE");
  }
  return date;
}

/**
 * Attaches (or replaces) the document a form field asks for, kept privately
 * (module spec §3, §20). The first document starts the application, like the
 * first answer. A document that asks for an expiry date needs one, in the
 * future. The file it replaces is deleted.
 */
export async function attachApplicationDocument(params: {
  account: ApplicantAccount;
  source: RiderApplicationSource;
  locale?: string;
  key: string;
  file: unknown;
  expiresOn?: string;
  now?: Date;
}): Promise<{ application: IRiderApplication; document: IApplicationDocument; form: LoadedApplicationForm }> {
  const now = params.now ?? new Date();
  const form = await loadApplicationForm();
  const field = documentFieldsOf(form.steps).find((candidate) => candidate.key === params.key);
  if (!field) {
    throw validationRefusal({ key: ["The application form does not ask for this document."] }, "UNKNOWN_DOCUMENT");
  }
  const expiresOn = checkedExpiry(field, params.expiresOn, now);

  const application = await currentOrNew({ ...params, now });
  if (!EDITABLE_APPLICATION_STATUSES.includes(application.status)) throw locked();

  let stored;
  try {
    stored = await storePrivateDocument({ userId: params.account.id, file: params.file });
  } catch (error) {
    if (error instanceof RiderUploadError) throw uploadRefusal(error);
    throw error;
  }
  const document: IApplicationDocument = {
    _id: new Types.ObjectId(),
    key: params.key,
    storageKey: stored.storageKey,
    fileName: stored.fileName,
    mimeType: stored.mimeType,
    size: stored.size,
    ...(expiresOn ? { expiresOn } : {}),
    neededForWork: field.neededForWork,
    uploadedAt: now,
    review: DOCUMENT_REVIEW.PENDING,
  };

  const editable = { _id: application._id, open: true, status: { $in: EDITABLE_APPLICATION_STATUSES } };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const current = await RiderApplication.findById(application._id)
      .select("+documents.storageKey")
      .lean<IRiderApplication | null>();
    const previous = current?.documents.find((candidate) => candidate.key === params.key);
    const updated = previous
      ? await RiderApplication.findOneAndUpdate(
          { ...editable, "documents.key": params.key },
          { $set: { "documents.$": document } },
          { new: true },
        ).lean<IRiderApplication | null>()
      : await RiderApplication.findOneAndUpdate(
          { ...editable, "documents.key": { $ne: params.key } },
          { $push: { documents: document } },
          { new: true },
        ).lean<IRiderApplication | null>();
    if (updated) {
      if (previous) await removePrivateDocument(previous.storageKey);
      return { application: updated, document, form };
    }
    // It may have been locked meanwhile; or another upload of the same key won the race: look again once.
    const state = await RiderApplication.findById(application._id).select("status open").lean<Pick<IRiderApplication, "status" | "open"> | null>();
    if (!state || !state.open || !EDITABLE_APPLICATION_STATUSES.includes(state.status)) break;
  }
  await removePrivateDocument(document.storageKey);
  throw locked();
}

/** The keys of the required questions and documents still missing, for an editable application. */
export function missingFor(form: LoadedApplicationForm, application: IRiderApplication): Record<string, string[]> {
  return incompleteFields(form.steps, application.answers ?? {}, new Set((application.documents ?? []).map((doc) => doc.key)));
}

/**
 * Submits the application — or resubmits it after changes were asked for.
 * Every required question and document must be there, and a document that has
 * since expired is not a document. The reviewers and the applicant are told.
 */
export async function submitApplication(params: {
  account: ApplicantAccount;
  locale?: string;
  now?: Date;
}): Promise<IRiderApplication> {
  const now = params.now ?? new Date();
  const { account } = params;
  await connectDB();
  const [onboarding, { open, latest }] = await Promise.all([loadOnboardingSettings(), readApplications(account.id)]);
  if (!open) throw applicationRefusal("APPLICATION_NOT_FOUND", "You have no application to submit.", 404);
  const standing = computeStanding({ role: account.role, open, latest, onboarding, source: open.source, now });
  if (!standing.canApply) throw refusalFor(standing.cannotApplyBecause ?? "NOT_ELIGIBLE");
  if (!EDITABLE_APPLICATION_STATUSES.includes(open.status)) throw locked();

  const form = await loadApplicationForm();
  const errors = missingFor(form, open);
  const labelOf = new Map(documentFieldsOf(form.steps).map((field) => [field.key, field.label ?? field.defaultLabel]));
  for (const document of open.documents) {
    if (document.expiresOn && document.expiresOn.getTime() <= startOfUtcDay(now).getTime()) {
      errors[document.key] = [`${labelOf.get(document.key) ?? document.key} has expired. Upload a current one.`];
    }
  }
  if (Object.keys(errors).length) throw validationRefusal(errors, "APPLICATION_INCOMPLETE");

  const resubmitted = open.status === RIDER_APPLICATION_STATUS.CHANGES_NEEDED;
  const updated = await RiderApplication.findOneAndUpdate(
    { _id: open._id, open: true, status: open.status },
    {
      $set: {
        status: RIDER_APPLICATION_STATUS.SUBMITTED,
        submittedAt: now,
        ...(open.firstSubmittedAt ? {} : { firstSubmittedAt: now }),
        ...(params.locale ? { locale: params.locale } : {}),
      },
      $unset: { changes: 1, review: 1 },
    },
    { new: true },
  ).lean<IRiderApplication | null>();
  if (!updated) throw locked();

  await notifyApplicationReceived({
    applicationId: updated._id,
    userId: account.id,
    name: account.name,
    locale: updated.locale,
    resubmitted,
    submission: updated.rounds.length + 1,
  });
  return updated;
}

/**
 * Withdraws the application before a decision. Its files are deleted when the
 * retention period (Settings → Rider onboarding) is over.
 */
export async function withdrawApplication(params: { account: ApplicantAccount; now?: Date }): Promise<IRiderApplication> {
  const now = params.now ?? new Date();
  await connectDB();
  const onboarding = await loadOnboardingSettings();
  const updated = await RiderApplication.findOneAndUpdate(
    { userId: params.account.id, open: true, status: { $in: OPEN_APPLICATION_STATUSES } },
    {
      $set: {
        status: RIDER_APPLICATION_STATUS.WITHDRAWN,
        open: false,
        withdrawnAt: now,
        purgeAt: addDays(now, onboarding.documentRetentionDays),
      },
      $unset: { review: 1, changes: 1 },
    },
    { new: true },
  ).lean<IRiderApplication | null>();
  if (!updated) throw applicationRefusal("APPLICATION_NOT_FOUND", "You have no application to withdraw.", 404);
  return updated;
}

export interface ApplicantState {
  account: ApplicantAccount;
  standing: Standing;
  form: LoadedApplicationForm;
  /** The details of a good invitation token, to fill the form in with. */
  invite?: { name: string; email: string; phone?: string };
}

/**
 * Everything the application screen shows: the form, their application, and
 * whether they can apply. A token that is sent must be good for this account
 * — an expired or used link, or one for another email, is said so.
 */
export async function readApplicantState(params: {
  userId: string;
  source: RiderApplicationSource;
  inviteToken?: string;
  now?: Date;
}): Promise<ApplicantState> {
  const now = params.now ?? new Date();
  const account = await loadApplicantAccount(params.userId);
  let invite: ApplicantState["invite"];
  if (params.inviteToken) {
    const checked = await checkInvite(params.inviteToken, now);
    if (!checked.ok) throw inviteRefusal(checked.reason);
    if (checked.invite.email.toLowerCase() !== account.email.toLowerCase()) {
      throw applicationRefusal(
        "INVITE_EMAIL_MISMATCH",
        "This invitation was sent to another email address. Sign in with the invited one.",
      );
    }
    invite = {
      name: checked.invite.name,
      email: checked.invite.email,
      ...(checked.invite.phone ? { phone: checked.invite.phone } : {}),
    };
  }
  const [standing, form] = await Promise.all([
    readStanding(account, invite ? "invite" : params.source, now),
    loadApplicationForm(),
  ]);
  return { account, standing, form, ...(invite ? { invite } : {}) };
}
