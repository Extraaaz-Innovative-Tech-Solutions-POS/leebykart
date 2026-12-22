import type {
  Application,
  ApplicationDocument,
  ApplicationForm,
  ApplicationState,
  FormField,
  FormFieldType,
  FormStep,
  RequestedChange,
} from "@/contracts/mobile/rider/v1/application";
import type { MyDocuments, RiderDocument as RiderDocumentDto } from "@/contracts/mobile/rider/v1/documents";
import type { IApplicationDocument, IReviewNote, IRiderApplication } from "@/models/rider-application.model";
import { EDITABLE_APPLICATION_STATUSES, OPEN_APPLICATION_STATUSES } from "@/models/rider-application.model";
import type { IRiderDocument } from "@/models/rider-document.model";
import type { FormFieldSpec, FormStepSpec } from "./application-form";
import type { LoadedApplicationForm } from "./application-form-data";
import { missingFor, type ApplicantState } from "./application";
import type { DeliverySay } from "./copy";
import { RIDER_DOCUMENT_MIME_TYPES, RIDER_UPLOAD_MAX_BYTES } from "./private-files";
import { daysLeft, documentLabel, documentStatus } from "./rider-documents";

/**
 * The application as the Rider app and the website's status page read it
 * (contracts/mobile/rider/v1/application.ts): the form in the reader's
 * language, their answers, their documents without the files' storage keys
 * (which never leave the server), and what they can do next.
 */

export const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/** What `say` returns for a key it does not know is the key itself. */
function sayOr(say: DeliverySay, key: string, fallback: string): string {
  const text = say(key);
  return text === key ? fallback : text;
}

const withoutNamespace = (labelKey: string) => labelKey.replace(/^delivery\./, "");

/** The store's own wording, else the default in the reader's language. */
export function fieldLabel(field: Pick<FormFieldSpec, "label" | "labelKey" | "defaultLabel">, say: DeliverySay): string {
  if (field.label) return field.label;
  return field.labelKey ? sayOr(say, withoutNamespace(field.labelKey), field.defaultLabel) : field.defaultLabel;
}

function stepLabel(step: FormStepSpec, say: DeliverySay): string {
  if (step.label) return step.label;
  return step.labelKey ? sayOr(say, withoutNamespace(step.labelKey), step.defaultLabel) : step.defaultLabel;
}

const TYPES: Record<string, FormFieldType> = {
  text: "text",
  textarea: "textarea",
  email: "email",
  phone: "phone",
  date: "date",
  select: "select",
  multiselect: "multiselect",
  checkbox: "checkbox",
  document: "document",
};

/** The choices of a select or multiselect, in the reader's language. */
function optionsOf(field: FormFieldSpec, form: LoadedApplicationForm, say: DeliverySay): FormField["options"] {
  if (field.optionsFrom === "vehicleTypes") {
    return (form.options.vehicleTypes ?? []).map((value) => ({ value, label: sayOr(say, `application.vehicleTypes.${value}`, value) }));
  }
  if (field.optionsFrom === "branches") return form.branches.map((branch) => ({ value: branch.id, label: branch.name }));
  if (field.optionsFrom === "zones") return form.zones.map((zone) => ({ value: zone.id, label: zone.name }));
  return field.options.map((option) => ({ value: option.value, label: option.label || option.value }));
}

export function presentForm(form: LoadedApplicationForm, say: DeliverySay): ApplicationForm {
  return {
    steps: form.steps.map(
      (step): FormStep => ({
        key: step.key,
        kind: step.kind === "account" || step.kind === "review" ? step.kind : "custom",
        label: stepLabel(step, say),
        fields: step.fields.map(
          (field): FormField => ({
            key: field.key,
            type: TYPES[field.widget] ?? "text",
            label: fieldLabel(field, say),
            ...(field.placeholder ? { placeholder: field.placeholder } : {}),
            ...(field.helpText ? { helpText: field.helpText } : {}),
            required: field.required,
            fromAccount: field.account,
            options: field.widget === "select" || field.widget === "multiselect" ? optionsOf(field, form, say) : [],
            ...(field.isDocument
              ? {
                  document: {
                    askExpiry: field.askExpiry,
                    neededForWork: field.neededForWork,
                    accepts: [...RIDER_DOCUMENT_MIME_TYPES],
                    maxBytes: RIDER_UPLOAD_MAX_BYTES,
                  },
                }
              : {}),
          }),
        ),
      }),
    ),
  };
}

/** The form's field labels by key, in the reader's language. */
export const documentLabels = (form: LoadedApplicationForm, say: DeliverySay) =>
  new Map(form.steps.flatMap((step) => step.fields).map((field) => [field.key, fieldLabel(field, say)] as const));

const notes = (entries: IReviewNote[] | undefined, labels: Map<string, string>): RequestedChange[] =>
  (entries ?? []).map((entry) => ({ key: entry.key, label: labels.get(entry.key) ?? entry.key, note: entry.note }));

export function presentApplicationDocument(
  document: IApplicationDocument,
  labels: Map<string, string>,
): ApplicationDocument {
  return {
    key: document.key,
    label: labels.get(document.key) ?? document.key,
    fileName: document.fileName,
    mimeType: document.mimeType,
    size: document.size,
    ...(document.expiresOn ? { expiresOn: isoDay(document.expiresOn) } : {}),
    uploadedAt: document.uploadedAt.toISOString(),
    review: document.review,
    ...(document.reviewNote ? { note: document.reviewNote } : {}),
  };
}

export function presentApplication(
  application: IRiderApplication,
  form: LoadedApplicationForm,
  say: DeliverySay,
  /** The store's rules allow them to carry on (an open draft in a closed store cannot be edited). */
  mayEdit = true,
): Application {
  const labels = documentLabels(form, say);
  const canEdit = mayEdit && EDITABLE_APPLICATION_STATUSES.includes(application.status);
  const asked = new Set(form.steps.flatMap((step) => step.fields).filter((f) => !f.account && !f.isDocument).map((f) => f.key));
  const answers = Object.fromEntries(Object.entries(application.answers ?? {}).filter(([key]) => asked.has(key)));
  return {
    id: String(application._id),
    status: application.status,
    source: application.source,
    answers: answers as Application["answers"],
    documents: (application.documents ?? []).map((document) => presentApplicationDocument(document, labels)),
    ...(application.changes
      ? {
          changes: {
            fields: notes(application.changes.fields, labels),
            documents: notes(application.changes.documents, labels),
            ...(application.changes.note ? { note: application.changes.note } : {}),
            requestedAt: application.changes.requestedAt.toISOString(),
          },
        }
      : {}),
    rounds: (application.rounds ?? []).map((round) => ({
      number: round.number,
      decision: round.decision,
      at: round.at.toISOString(),
      ...(round.note ? { note: round.note } : {}),
      ...(round.reason ? { reason: round.reason } : {}),
      fields: notes(round.fields, labels),
      documents: notes(round.documents, labels),
    })),
    ...(application.decision?.reason ? { decisionReason: application.decision.reason } : {}),
    incomplete: canEdit ? Object.keys(missingFor(form, application)) : [],
    canEdit,
    canWithdraw: OPEN_APPLICATION_STATUSES.includes(application.status),
    ...(application.submittedAt ? { submittedAt: application.submittedAt.toISOString() } : {}),
    ...(application.decidedAt ? { decidedAt: application.decidedAt.toISOString() } : {}),
    createdAt: application.createdAt.toISOString(),
    updatedAt: application.updatedAt.toISOString(),
  };
}

export function presentState(state: ApplicantState, say: DeliverySay): ApplicationState {
  const { standing, form, account, invite } = state;
  const open = Boolean(standing.application?.open);
  return {
    form: presentForm(form, say),
    applicant: { name: account.name, email: account.email, ...(account.phone ? { phone: account.phone } : {}) },
    ...(standing.application ? { application: presentApplication(standing.application, form, say, standing.canApply) } : {}),
    canApply: !open && standing.canApply,
    ...(standing.cannotApplyBecause ? { cannotApplyBecause: standing.cannotApplyBecause } : {}),
    ...(standing.reapplyAt ? { reapplyAt: standing.reapplyAt.toISOString() } : {}),
    ...(invite ? { invite } : {}),
  };
}

/** A rider's document as their app lists it (contracts/mobile/rider/v1/documents.ts). */
export function presentRiderDocument(
  document: IRiderDocument,
  context: { now: Date; firstReminderDays: number; say: DeliverySay },
): RiderDocumentDto {
  const { current, renewal } = document;
  return {
    key: document.key,
    label: documentLabel(document, context.say),
    status: documentStatus(document, context.now, context.firstReminderDays),
    neededForWork: document.neededForWork,
    fileName: current.fileName,
    mimeType: current.mimeType,
    ...(current.expiresOn
      ? { expiresOn: isoDay(current.expiresOn), daysLeft: daysLeft(current.expiresOn, context.now) }
      : {}),
    uploadedAt: current.uploadedAt.toISOString(),
    ...(renewal
      ? {
          renewal: {
            fileName: renewal.fileName,
            ...(renewal.expiresOn ? { expiresOn: isoDay(renewal.expiresOn) } : {}),
            uploadedAt: renewal.uploadedAt.toISOString(),
          },
        }
      : {}),
  };
}

export function presentMyDocuments(
  documents: IRiderDocument[],
  context: { now: Date; firstReminderDays: number; say: DeliverySay; paused: boolean },
): MyDocuments {
  return {
    items: documents.map((document) => presentRiderDocument(document, context)),
    paused: context.paused,
  };
}
