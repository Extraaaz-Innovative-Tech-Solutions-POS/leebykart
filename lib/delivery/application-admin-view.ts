import { Types } from "mongoose";
import { connectDB } from "@/lib/db";
import type { IRiderApplication } from "@/models/rider-application.model";
import { OPEN_APPLICATION_STATUSES } from "@/models/rider-application.model";
import type { IRiderDocument } from "@/models/rider-document.model";
import type { IRiderInvite } from "@/models/rider-invite.model";
import { getSettings } from "@/models/settings.model";
import { User } from "@/models/user.model";
import { DEFAULT_RIDER_MAX_ACTIVE_JOBS } from "@/models/rider-profile.model";
import type { LoadedApplicationForm } from "./application-form-data";
import { fieldLabel, isoDay } from "./application-view";
import { daysLeft, documentLabel, documentStatus } from "./rider-documents";

/**
 * Applications, invitations and documents as the dashboard shows them to
 * whoever may view or review rider applications (module spec §3, §19). Unlike
 * the Rider app's, these name people, link to the private files (opened only
 * through the dashboard's own routes, which hold a short-lived link) and
 * carry what a reviewer needs to decide: the answers laid out by the form,
 * each round, and the choices an approval makes.
 */

type NamedUser = { _id: unknown; name?: string; email?: string; phone?: string; image?: string };

/** Users by id, for the names on a page of records. */
export async function usersById(ids: unknown[]): Promise<Map<string, NamedUser>> {
  const unique = [...new Set(ids.filter(Boolean).map(String))].filter((id) => Types.ObjectId.isValid(id));
  if (!unique.length) return new Map();
  await connectDB();
  const users = await User.find({ _id: { $in: unique } })
    .select("name email phone image")
    .lean<NamedUser[]>();
  return new Map(users.map((user) => [String(user._id), user]));
}

const person = (user: NamedUser | undefined, id: unknown) => ({
  id: String(id),
  name: user?.name ?? "Unknown",
  ...(user?.email ? { email: user.email } : {}),
});

/** One row of the queue. */
export function applicationListItem(
  application: IRiderApplication,
  users: Map<string, NamedUser>,
) {
  const applicant = users.get(String(application.userId));
  return {
    id: String(application._id),
    status: application.status,
    source: application.source,
    applicant: {
      ...person(applicant, application.userId),
      ...(applicant?.phone ? { phone: applicant.phone } : {}),
      ...(applicant?.image ? { image: applicant.image } : {}),
    },
    documents: (application.documents ?? []).length,
    rounds: (application.rounds ?? []).length,
    ...(application.review
      ? { reviewer: { ...person(users.get(String(application.review.by)), application.review.by), at: application.review.at } }
      : {}),
    ...(application.submittedAt ? { submittedAt: application.submittedAt } : {}),
    ...(application.decidedAt ? { decidedAt: application.decidedAt } : {}),
    createdAt: application.createdAt,
    updatedAt: application.updatedAt,
  };
}

/** What an approval offers, and starts from: the store's choices, and the applicant's own preferences. */
export async function approvalChoices(application: IRiderApplication, form: LoadedApplicationForm, invite?: Pick<IRiderInvite, "branchId" | "payPlanId"> | null) {
  const settings = await getSettings();
  const plans = settings.riderPay?.plans ?? [];
  const answers = application.answers ?? {};
  const preferredBranch = typeof answers.preferredBranch === "string" ? answers.preferredBranch : invite?.branchId;
  const preferredZones = Array.isArray(answers.preferredZones) ? (answers.preferredZones as string[]) : [];
  const branchIds = new Set(form.branches.map((branch) => branch.id));
  const zoneIds = new Set(form.zones.map((zone) => zone.id));
  return {
    options: {
      branches: form.branches,
      zones: form.zones,
      payPlans: plans.map((plan) => ({ id: plan.id, name: plan.name, isDefault: Boolean(plan.isDefault) })),
    },
    suggested: {
      branchIds: preferredBranch && branchIds.has(preferredBranch) ? [preferredBranch] : [],
      zoneIds: preferredZones.filter((id) => zoneIds.has(id)),
      ...(invite?.payPlanId && plans.some((plan) => plan.id === invite.payPlanId)
        ? { payPlanId: invite.payPlanId }
        : plans.find((plan) => plan.isDefault)
          ? { payPlanId: plans.find((plan) => plan.isDefault)!.id }
          : {}),
    },
    /** What a rider gets when their profile sets nothing: shown beside the two limits an approval may set. */
    defaults: {
      maxActiveJobs: settings.delivery?.maxActiveJobsDefault ?? DEFAULT_RIDER_MAX_ACTIVE_JOBS,
      cashLimit: settings.delivery?.cashLimit ?? 0,
    },
  };
}

/** A full application for the reviewer. */
export async function applicationDetail(
  application: IRiderApplication,
  form: LoadedApplicationForm,
  say: Parameters<typeof fieldLabel>[1],
  viewer: { id: string; mayReview: boolean },
  invite?: IRiderInvite | null,
) {
  const users = await usersById([
    application.userId,
    application.review?.by,
    application.decision?.by,
    ...(application.rounds ?? []).map((round) => round.by),
  ]);
  const applicant = users.get(String(application.userId));
  const labelOf = new Map(form.steps.flatMap((step) => step.fields).map((field) => [field.key, fieldLabel(field, say)] as const));
  const answers = application.answers ?? {};
  const documentByKey = new Map((application.documents ?? []).map((document) => [document.key, document] as const));
  const choice = new Map<string, string>();
  for (const field of form.steps.flatMap((step) => step.fields)) {
    if (field.optionsFrom === "branches") form.branches.forEach((branch) => choice.set(`${field.key}:${branch.id}`, branch.name));
    else if (field.optionsFrom === "zones") form.zones.forEach((zone) => choice.set(`${field.key}:${zone.id}`, zone.name));
    else for (const option of field.options) choice.set(`${field.key}:${option.value}`, option.label || option.value);
  }
  const readable = (key: string, value: unknown): string | boolean | undefined => {
    if (typeof value === "boolean") return value;
    if (Array.isArray(value)) return value.map((entry) => choice.get(`${key}:${entry}`) ?? String(entry)).join(", ");
    if (typeof value === "string") return choice.get(`${key}:${value}`) ?? value;
    return undefined;
  };
  const choices = await approvalChoices(application, form, invite);
  const inReview = application.status === "in_review";
  const mine = String(application.review?.by) === viewer.id;

  return {
    id: String(application._id),
    status: application.status,
    source: application.source,
    applicant: {
      ...person(applicant, application.userId),
      ...(applicant?.phone ? { phone: applicant.phone } : {}),
      ...(applicant?.image ? { image: applicant.image } : {}),
    },
    /** The answers in the order of the form, with the words the applicant saw. */
    steps: form.steps
      .filter((step) => step.fields.some((field) => !field.account))
      .map((step) => ({
        key: step.key,
        label: step.label ?? step.defaultLabel,
        fields: step.fields
          .filter((field) => !field.account)
          .map((field) => {
            const document = field.isDocument ? documentByKey.get(field.key) : undefined;
            return {
              key: field.key,
              label: fieldLabel(field, say),
              type: field.widget,
              required: field.required,
              ...(field.isDocument
                ? { document: document ? documentView(application, document) : null, askExpiry: field.askExpiry, neededForWork: field.neededForWork }
                : { value: readable(field.key, answers[field.key]) ?? null }),
            };
          }),
      })),
    answers,
    ...(application.changes
      ? { changes: { ...application.changes, fields: application.changes.fields, documents: application.changes.documents } }
      : {}),
    rounds: (application.rounds ?? []).map((round) => ({
      ...round,
      by: person(users.get(String(round.by)), round.by),
      fields: round.fields.map((entry) => ({ ...entry, label: labelOf.get(entry.key) ?? entry.key })),
      documents: round.documents.map((entry) => ({ ...entry, label: labelOf.get(entry.key) ?? entry.key })),
    })),
    ...(application.review
      ? { review: { by: person(users.get(String(application.review.by)), application.review.by), at: application.review.at } }
      : {}),
    ...(application.decision
      ? {
          decision: {
            ...application.decision,
            by: person(users.get(String(application.decision.by)), application.decision.by),
          },
        }
      : {}),
    ...(invite
      ? {
          invite: {
            id: String(invite._id),
            name: invite.name,
            email: invite.email,
            ...(invite.phone ? { phone: invite.phone } : {}),
            sentVia: invite.sentVia ?? [],
            createdAt: invite.createdAt,
          },
        }
      : {}),
    ...(application.locale ? { locale: application.locale } : {}),
    ...(application.reapplyAt ? { reapplyAt: application.reapplyAt } : {}),
    ...(application.submittedAt ? { submittedAt: application.submittedAt } : {}),
    ...(application.decidedAt ? { decidedAt: application.decidedAt } : {}),
    createdAt: application.createdAt,
    updatedAt: application.updatedAt,
    ...choices,
    /** What this reviewer can do with it now. */
    actions: {
      canTake: viewer.mayReview && (application.status === "submitted" || (inReview && !mine)),
      canDecide: viewer.mayReview && inReview && mine,
      /** Another reviewer holds it; taking over is possible. */
      takenBy: inReview && !mine ? application.review?.by && String(application.review.by) : undefined,
      open: OPEN_APPLICATION_STATUSES.includes(application.status),
    },
  };
}

/** An application's document for the reviewer: the facts, and the dashboard link that opens the file. */
export function documentView(application: Pick<IRiderApplication, "_id">, document: IRiderApplication["documents"][number]) {
  return {
    id: String(document._id),
    key: document.key,
    fileName: document.fileName,
    mimeType: document.mimeType,
    size: document.size,
    ...(document.expiresOn ? { expiresOn: isoDay(document.expiresOn) } : {}),
    neededForWork: document.neededForWork,
    uploadedAt: document.uploadedAt,
    review: document.review,
    ...(document.reviewNote ? { note: document.reviewNote } : {}),
    url: `/api/admin/rider-applications/${String(application._id)}/documents/${String(document._id)}`,
  };
}

/** A rider's document for the reviewer: its state, history and the links that open the file and a waiting renewal. */
export function riderDocumentAdminView(
  document: IRiderDocument,
  context: { now: Date; firstReminderDays: number; riderName?: string; riderPaused?: boolean },
) {
  const base = `/api/admin/riders/${String(document.riderId)}/documents/${String(document._id)}`;
  return {
    id: String(document._id),
    riderId: String(document.riderId),
    ...(context.riderName ? { riderName: context.riderName } : {}),
    ...(context.riderPaused !== undefined ? { riderPaused: context.riderPaused } : {}),
    key: document.key,
    label: documentLabel(document),
    status: documentStatus(document, context.now, context.firstReminderDays),
    neededForWork: document.neededForWork,
    fileName: document.current.fileName,
    mimeType: document.current.mimeType,
    ...(document.current.expiresOn
      ? { expiresOn: isoDay(document.current.expiresOn), daysLeft: daysLeft(document.current.expiresOn, context.now) }
      : {}),
    uploadedAt: document.current.uploadedAt,
    url: base,
    ...(document.renewal
      ? {
          renewal: {
            fileName: document.renewal.fileName,
            mimeType: document.renewal.mimeType,
            ...(document.renewal.expiresOn ? { expiresOn: isoDay(document.renewal.expiresOn) } : {}),
            uploadedAt: document.renewal.uploadedAt,
            url: `${base}?file=renewal`,
          },
        }
      : {}),
    history: (document.history ?? []).map((event) => ({ at: event.at, event: event.event, ...(event.note ? { note: event.note } : {}) })),
  };
}

/** One invitation in the manager's list. */
export function inviteView(invite: IRiderInvite, users: Map<string, NamedUser>, now: Date) {
  return {
    id: String(invite._id),
    name: invite.name,
    email: invite.email,
    ...(invite.phone ? { phone: invite.phone } : {}),
    status: invite.usedAt ? "used" : invite.expiresAt.getTime() <= now.getTime() ? "expired" : "pending",
    expiresAt: invite.expiresAt,
    ...(invite.usedAt ? { usedAt: invite.usedAt } : {}),
    ...(invite.applicationId ? { applicationId: String(invite.applicationId) } : {}),
    ...(invite.branchId ? { branchId: invite.branchId } : {}),
    ...(invite.payPlanId ? { payPlanId: invite.payPlanId } : {}),
    sentVia: invite.sentVia ?? [],
    invitedBy: person(users.get(String(invite.createdBy)), invite.createdBy),
    createdAt: invite.createdAt,
  };
}
