import {
  ONBOARDING_STEP_KINDS,
  type OnboardingFieldWidget,
  type OnboardingStepKind,
  type RegistryField,
  type RegistryStep,
} from "@/lib/vendors/vendor-onboarding-fields";
import { buildEditableTemplate, type OnboardingFlow } from "@/lib/vendors/onboarding-template-editor";
import type { IOnboardingTemplate } from "@/models/onboardingTemplate.model";

/**
 * The form people fill in to become a rider (module spec §3): the same form
 * builder the store uses for seller sign-up, over its own default form. This
 * file is the default form (`RIDER_FORM_REGISTRY`), how a store's changes to
 * it are merged in (`formStepsFrom`), and how an applicant's answers are
 * cleaned and checked against it. No database: the callers load the template
 * and the store's branches and zones and pass them in.
 *
 *   Account         name and email — the account's own, never asked twice
 *   Personal        phone, date of birth, address, emergency contact
 *   Vehicle         type, number plate, preferred branch and zones
 *   Documents       photo, national ID, driving licence, vehicle registration
 *   Payout account  method, account name and number
 *   Review          check everything and submit
 *
 * Answers are stored by field key. A document is a file, not an answer: it is
 * kept beside the answers, under the same key.
 */

const S = ONBOARDING_STEP_KINDS;

const field = (
  key: string,
  widget: OnboardingFieldWidget,
  defaultLabel: string,
  extra: Partial<RegistryField> = {},
): RegistryField => ({ key, widget, labelKey: `delivery.application.fields.${key}`, defaultLabel, ...extra });

const step = (key: string, kind: OnboardingStepKind, defaultLabel: string, fields: RegistryField[]): RegistryStep => ({
  key,
  kind,
  labelKey: `delivery.application.steps.${key}`,
  defaultLabel,
  fields,
});

export const RIDER_FORM_REGISTRY: RegistryStep[] = [
  step("account", S.ACCOUNT, "Your account", [
    field("name", "text", "Full name", { locked: true }),
    field("email", "email", "Email", { locked: true }),
  ]),
  step("personal", S.CUSTOM, "About you", [
    field("phone", "phone", "Phone number", { requiredByDefault: true }),
    field("dateOfBirth", "date", "Date of birth", { requiredByDefault: true }),
    field("address", "textarea", "Home address", { requiredByDefault: true }),
    field("emergencyContactName", "text", "Emergency contact name", { requiredByDefault: true }),
    field("emergencyContactPhone", "phone", "Emergency contact phone", { requiredByDefault: true }),
  ]),
  step("vehicle", S.CUSTOM, "Your vehicle", [
    field("vehicleType", "select", "Vehicle type", { requiredByDefault: true, optionsFrom: "vehicleTypes" }),
    field("numberPlate", "text", "Number plate"),
    field("preferredBranch", "select", "Preferred branch", { optionsFrom: "branches" }),
    field("preferredZones", "multiselect", "Preferred zones", { optionsFrom: "zones" }),
  ]),
  step("documents", S.CUSTOM, "Documents", [
    field("photo", "document", "Your photo", { requiredByDefault: true, isDocument: true }),
    field("nationalId", "document", "National ID", {
      requiredByDefault: true,
      isDocument: true,
      askExpiry: true,
    }),
    field("drivingLicence", "document", "Driving licence", {
      isDocument: true,
      askExpiry: true,
      neededForWork: true,
    }),
    field("vehicleRegistration", "document", "Vehicle registration", {
      isDocument: true,
      askExpiry: true,
      neededForWork: true,
    }),
  ]),
  step("payout", S.CUSTOM, "Payout account", [
    field("payoutMethod", "text", "Payout method"),
    field("payoutAccountName", "text", "Account name"),
    field("payoutAccountNumber", "text", "Account number"),
  ]),
  step("review", S.REVIEW, "Review", []),
];

/** What a store may add to the form on its own: a short answer, a long one, a choice, a tick, a date, a document. */
export const RIDER_CUSTOM_FIELD_TYPES: OnboardingFieldWidget[] = [
  "text",
  "textarea",
  "select",
  "checkbox",
  "date",
  "document",
];

export const RIDER_FLOW: OnboardingFlow = {
  registry: RIDER_FORM_REGISTRY,
  customFieldTypes: RIDER_CUSTOM_FIELD_TYPES,
};

export type FormOptionSource = NonNullable<RegistryField["optionsFrom"]>;

export interface FormFieldSpec {
  key: string;
  widget: OnboardingFieldWidget;
  system: boolean;
  /** The store's own wording, or null to use the default. */
  label: string | null;
  /** The locale key of the default wording, `delivery.application.…`. */
  labelKey?: string;
  defaultLabel: string;
  placeholder: string | null;
  helpText: string | null;
  required: boolean;
  /** The account's own detail (name, email): shown, never asked for again. */
  account: boolean;
  isDocument: boolean;
  /** A document asks for its expiry date. */
  askExpiry: boolean;
  /** A document the rider is paused without once it has expired. */
  neededForWork: boolean;
  optionsFrom?: FormOptionSource;
  /** The choices of a custom select; the store-supplied ones come from `optionsFrom`. */
  options: Array<{ label: string; value: string }>;
}

export interface FormStepSpec {
  key: string;
  kind: OnboardingStepKind;
  label: string | null;
  labelKey?: string;
  defaultLabel: string;
  fields: FormFieldSpec[];
}

/**
 * The form as applicants see it: the default form with the store's changes
 * merged in, a step the store switched off left out (the account and review
 * steps cannot be switched off), and a field the store hid left out (a
 * locked one cannot be hidden).
 */
export function formStepsFrom(template: IOnboardingTemplate | null | undefined): FormStepSpec[] {
  const editable = buildEditableTemplate(template, [], RIDER_FLOW);
  const steps: FormStepSpec[] = [];
  for (const stepOf of editable.steps) {
    const structural = stepOf.kind === S.ACCOUNT || stepOf.kind === S.REVIEW;
    if (!stepOf.enabled && !structural) continue;
    steps.push({
      key: stepOf.key,
      kind: stepOf.kind,
      label: stepOf.label.trim() || null,
      labelKey: stepOf.system ? stepOf.labelKey : undefined,
      defaultLabel: stepOf.defaultLabel,
      fields: stepOf.fields
        .filter((f) => f.visible || f.locked)
        .map((f) => ({
          key: f.key,
          widget: f.widget,
          system: f.system,
          label: f.label.trim() || null,
          labelKey: f.system ? f.labelKey : undefined,
          defaultLabel: f.defaultLabel,
          placeholder: f.placeholder.trim() || null,
          helpText: f.helpText.trim() || null,
          required: f.required,
          account: stepOf.kind === S.ACCOUNT,
          isDocument: f.isDocument,
          askExpiry: Boolean(f.askExpiry),
          neededForWork: Boolean(f.neededForWork),
          ...(f.optionsFrom ? { optionsFrom: f.optionsFrom } : {}),
          options: f.widget === "select" ? (f.options ?? []).filter((o) => o.value.trim() !== "") : [],
        })),
    });
  }
  return steps;
}

/** The questions an applicant answers in words: not the account's own, not documents. */
export function answerFieldsOf(steps: readonly FormStepSpec[]): FormFieldSpec[] {
  return steps.flatMap((s) => s.fields).filter((f) => !f.account && !f.isDocument);
}

/** The documents the form asks for. */
export function documentFieldsOf(steps: readonly FormStepSpec[]): FormFieldSpec[] {
  return steps.flatMap((s) => s.fields).filter((f) => f.isDocument);
}

export type AnswerValue = string | boolean | string[];
export type Answers = Record<string, AnswerValue>;

/** The choices that come from the store, by source: the values an answer may take. */
export type OptionSets = Partial<Record<FormOptionSource, string[]>>;

const TEXT_MAX = 300;
const TEXTAREA_MAX = 2000;
const PHONE = /^\+?[0-9][0-9 ()\-.]{4,24}$/;
const EMAIL = /^\S+@\S+\.\S+$/;

/** `YYYY-MM-DD` as a date at midnight UTC, or null when it is not a real calendar date. */
export function parseDateOnly(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date
    : null;
}

export const startOfUtcDay = (date: Date) =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));

const fieldName = (f: FormFieldSpec) => f.label ?? f.defaultLabel;

/**
 * Clean what an applicant sent: keep the form's own questions, in the shape
 * each takes, and say what is wrong with an answer. A blank answer (an empty
 * string, an empty list, null) clears it, so it comes back in `cleared`.
 * Answers to questions the form does not ask are dropped without a word: the
 * store may have changed the form since the app loaded it.
 */
export function cleanAnswers(
  steps: readonly FormStepSpec[],
  input: Record<string, unknown>,
  options: OptionSets,
  now: Date = new Date(),
): { answers: Answers; cleared: string[]; errors: Record<string, string[]> } {
  const answers: Answers = {};
  const cleared: string[] = [];
  const errors: Record<string, string[]> = {};
  const fail = (f: FormFieldSpec, message: string) => {
    errors[f.key] = [message];
  };

  for (const f of answerFieldsOf(steps)) {
    if (!(f.key in input)) continue;
    const raw = input[f.key];
    const blank =
      raw === null ||
      raw === undefined ||
      (typeof raw === "string" && raw.trim() === "") ||
      (Array.isArray(raw) && raw.length === 0);
    if (blank) {
      cleared.push(f.key);
      continue;
    }

    switch (f.widget) {
      case "checkbox": {
        if (typeof raw !== "boolean") fail(f, `${fieldName(f)}: send true or false.`);
        else answers[f.key] = raw;
        break;
      }
      case "multiselect": {
        const allowed = f.optionsFrom ? (options[f.optionsFrom] ?? []) : f.options.map((o) => o.value);
        const values = Array.isArray(raw) ? raw : null;
        if (!values || values.some((v) => typeof v !== "string")) {
          fail(f, `${fieldName(f)}: send a list of choices.`);
        } else if (values.some((v) => !allowed.includes(v as string))) {
          fail(f, `${fieldName(f)}: choose from the options.`);
        } else {
          answers[f.key] = [...new Set(values as string[])];
        }
        break;
      }
      case "select": {
        const allowed = f.optionsFrom ? (options[f.optionsFrom] ?? []) : f.options.map((o) => o.value);
        if (typeof raw !== "string" || !allowed.includes(raw)) fail(f, `${fieldName(f)}: choose from the options.`);
        else answers[f.key] = raw;
        break;
      }
      case "date": {
        const date = parseDateOnly(raw);
        if (!date) {
          fail(f, `${fieldName(f)}: enter a date as YYYY-MM-DD.`);
        } else if (f.key === "dateOfBirth" && (date.getTime() >= now.getTime() || date.getUTCFullYear() < 1900)) {
          fail(f, `${fieldName(f)}: enter a date of birth in the past.`);
        } else {
          answers[f.key] = (raw as string).trim();
        }
        break;
      }
      case "phone": {
        if (typeof raw !== "string" || !PHONE.test(raw.trim())) fail(f, `${fieldName(f)}: enter a phone number.`);
        else answers[f.key] = raw.trim();
        break;
      }
      case "email": {
        if (typeof raw !== "string" || !EMAIL.test(raw.trim())) fail(f, `${fieldName(f)}: enter an email address.`);
        else answers[f.key] = raw.trim();
        break;
      }
      default: {
        const max = f.widget === "textarea" ? TEXTAREA_MAX : TEXT_MAX;
        if (typeof raw !== "string") fail(f, `${fieldName(f)}: send text.`);
        else if (raw.trim().length > max) fail(f, `${fieldName(f)}: at most ${max} characters.`);
        else answers[f.key] = raw.trim();
      }
    }
  }
  return { answers, cleared, errors };
}

/**
 * What stops an application from being submitted: a required question
 * unanswered, a required document not uploaded. A field map in the shape of
 * every other validation error, empty when it is complete.
 */
export function incompleteFields(
  steps: readonly FormStepSpec[],
  answers: Readonly<Record<string, unknown>>,
  uploadedDocumentKeys: ReadonlySet<string>,
): Record<string, string[]> {
  const errors: Record<string, string[]> = {};
  for (const f of steps.flatMap((s) => s.fields)) {
    if (!f.required || f.account) continue;
    if (f.isDocument) {
      if (!uploadedDocumentKeys.has(f.key)) errors[f.key] = [`${fieldName(f)} is required.`];
      continue;
    }
    const value = answers[f.key];
    const missing =
      f.widget === "checkbox"
        ? value !== true
        : value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0);
    if (missing) errors[f.key] = [`${fieldName(f)} is required.`];
  }
  return errors;
}
